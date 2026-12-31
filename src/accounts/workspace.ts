import { createProgress, DRAFT_KEY, parseProgress, PROMPT_DRAFTS_KEY } from '../model';
import type { Progress } from '../model';
import type { DraftStore, PracticeDraft } from '../practiceDrafts';
import { supabase } from './client';

export type DraftBackup = { latest: string | null; byPrompt: string | null; recovered?: PracticeDraft[] };
type WorkspaceRow = { progress: unknown; progress_revision: number; drafts: DraftBackup | null; drafts_revision: number };
type PendingDrafts = { revision: number; value: DraftBackup };
type DraftField = 'latest' | 'byPrompt';
export const emptyDrafts: DraftBackup = { latest: null, byPrompt: null };

export function readDraftBackup(store: Pick<Storage, 'getItem'>): DraftBackup {
  return { latest: store.getItem(DRAFT_KEY), byPrompt: store.getItem(PROMPT_DRAFTS_KEY) };
}

function draftField(key: string): DraftField {
  if (key === DRAFT_KEY) return 'latest';
  if (key === PROMPT_DRAFTS_KEY) return 'byPrompt';
  throw new Error('Unsupported draft field.');
}

export class CloudWorkspace {
  readonly id: string;
  readonly draftStore: DraftStore;
  progress: Progress;
  private progressRevision: number;
  private draftsRevision: number;
  private savedDrafts: DraftBackup;
  private pending: PendingDrafts | null;
  private pendingKey: string;
  private timer?: ReturnType<typeof setTimeout>;
  private activeSave?: Promise<void>;
  private status = '';
  private listeners = new Set<() => void>();

  constructor(id: string, row: WorkspaceRow | null) {
    this.id = id;
    this.progress = row?.progress ? parseProgress(JSON.stringify(row.progress)) : createProgress(false);
    this.progressRevision = row?.progress_revision ?? 0;
    this.draftsRevision = row?.drafts_revision ?? 0;
    this.savedDrafts = row?.drafts ?? emptyDrafts;
    this.pendingKey = `writing-award:pending-drafts:${id}`;
    this.pending = JSON.parse(localStorage.getItem(this.pendingKey) || 'null');
    this.draftStore = {
      getItem: key => (this.pending?.value ?? this.savedDrafts)[draftField(key)],
      setItem: (key, value) => this.queueDraft(draftField(key), value),
      removeItem: key => this.queueDraft(draftField(key), null),
    };
  }

  static async load(id: string) {
    if (!supabase) throw new Error('Account sync is unavailable.');
    const { data, error } = await supabase.from('writing_workspaces').select('progress, progress_revision, drafts, drafts_revision').eq('user_id', id).maybeSingle<WorkspaceRow>();
    if (error) throw error;
    return new CloudWorkspace(id, data);
  }

  private async write(progress: Progress | null, drafts: DraftBackup | null, draftsRevision = this.draftsRevision) {
    const expectedProgress = this.progressRevision;
    if (!supabase) throw new Error('Account sync is unavailable.');
    const { data: identity, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || identity.session?.user.id !== this.id) throw new Error('Sign in to the same account to continue syncing.');
    // Pin the bearer token so a background request can never switch to a different user.
    const { data, error } = await supabase.rpc('save_writing_workspace', {
      expected_progress: expectedProgress, new_progress: progress,
      expected_drafts: draftsRevision, new_drafts: drafts,
    }).setHeader('Authorization', `Bearer ${identity.session.access_token}`);
    if (error) throw error;
    if (data !== true) throw new Error('This workspace changed on another device. Reload it before saving further changes.');
    if (progress) { this.progress = progress; this.progressRevision++; }
    if (drafts) { this.savedDrafts = drafts; this.draftsRevision = draftsRevision + 1; }
  }

  async saveProgress(progress: Progress) {
    await this.write(progress, null);
  }

  async importBackup(progress: Progress, drafts: DraftBackup) {
    await this.flushDrafts();
    if (this.pending) throw new Error('Resolve the draft sync on this device before importing another backup.');
    await this.write(progress, drafts);
  }

  private queueDraft(field: DraftField, value: string | null) {
    const previous = this.pending?.value ?? this.savedDrafts;
    if (previous[field] === value) return;
    const next = { revision: this.pending?.revision ?? this.draftsRevision, value: { ...previous, [field]: value } };
    localStorage.setItem(this.pendingKey, JSON.stringify(next));
    this.pending = next;
    this.report('Draft saved on this device. Sync pending.');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flushDrafts(); }, 1000);
  }

  flushDrafts = async (): Promise<void> => {
    if (this.activeSave) await this.activeSave;
    const sent = this.pending;
    if (!sent || this.activeSave) return;
    this.activeSave = (async () => {
      try {
        await this.write(null, sent.value, sent.revision);
        if (this.pending === sent) {
          localStorage.removeItem(this.pendingKey);
          this.pending = null;
          this.report('Drafts synced.');
        } else if (this.pending) {
          this.pending = { ...this.pending, revision: this.draftsRevision };
          localStorage.setItem(this.pendingKey, JSON.stringify(this.pending));
        }
      } catch (error) {
        this.report(error instanceof Error ? error.message : 'Draft sync failed. Your draft is still on this device.');
      }
    })();
    try { await this.activeSave; } finally { this.activeSave = undefined; }
  };

  discardPendingAfterBackup() {
    if (this.pending) {
      localStorage.setItem(`writing-award:recovered-drafts:${this.id}`, JSON.stringify(this.pending.value));
      localStorage.removeItem(this.pendingKey);
      this.pending = null;
    }
  }

  recoveredDrafts() { return localStorage.getItem(`writing-award:recovered-drafts:${this.id}`); }
  readDrafts() { return this.pending?.value ?? this.savedDrafts; }
  hasPendingDrafts() { return !!this.pending; }
  getStatus = () => this.status;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private report(status: string) { this.status = status; for (const listener of this.listeners) listener(); }
}
