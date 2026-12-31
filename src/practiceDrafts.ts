import { DRAFT_KEY, MAX_VERSION_NAME_LENGTH, PROMPT_DRAFTS_KEY } from './model';
import type { PromptSelection, Task } from './model';
import { normalizeCategory, TASK_TYPES } from './scoring/types';
export type PracticeDraft = PromptSelection & { text: string; task: Task; name: string };
export const blankPractice = (task: Task = 2, promptId: string | null = null, question = ''): PracticeDraft => ({ text: '', name: '', task, promptId, question, source: promptId ? 'saved' : 'new' });
export const draftScope = (draft: PracticeDraft) => draft.promptId ? `prompt:${draft.promptId}` : draft.source === 'saved' ? `saved:${draft.task}` : 'new';
let resetEpoch = 0;
export const practiceDraftEpoch = () => resetEpoch;
export type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function clearPracticeDrafts(storage: DraftStore = localStorage): void { resetEpoch++; storage.removeItem(DRAFT_KEY); storage.removeItem(PROMPT_DRAFTS_KEY); }
export function parseDraft(value: unknown): PracticeDraft | null {
  if (!value || typeof value !== 'object') return null;
  const draft = value as Partial<PracticeDraft>;
  if (typeof draft.text !== 'string') return null;
  return {
    text: draft.text.slice(0, 100_000),
    name: typeof draft.name === 'string' ? draft.name.slice(0, MAX_VERSION_NAME_LENGTH) : '',
    task: draft.task === 1 ? 1 : 2,
    question: typeof draft.question === 'string' ? draft.question.slice(0, 12_000) : '',
    promptId: typeof draft.promptId === 'string' ? draft.promptId : null,
    source: draft.source === 'saved' || draft.promptId ? 'saved' : 'new',
    ...(draft.taskType && TASK_TYPES.includes(draft.taskType) ? {
      taskType: draft.taskType, category: normalizeCategory(draft.taskType, draft.category),
    } : {}),
    ...(typeof draft.imageId === 'string' ? { imageId: draft.imageId } : {}),
  };
}
function bank(storage: DraftStore): Record<string, PracticeDraft> {
  const raw = storage.getItem(PROMPT_DRAFTS_KEY);
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || parsed.version !== 1 || !parsed.drafts || typeof parsed.drafts !== 'object' || Array.isArray(parsed.drafts)) throw new Error('Could not read saved drafts. Please download a backup before starting over.');
  return parsed.drafts;
}
export function readPracticeDraft(storage: DraftStore = localStorage): PracticeDraft {
  try { return parseDraft(JSON.parse(storage.getItem(DRAFT_KEY) || 'null')) ?? blankPractice(); } catch { return blankPractice(); }
}
export function readScopedDraft(target: PracticeDraft, storage: DraftStore = localStorage): PracticeDraft {
  const stored = parseDraft(bank(storage)[draftScope(target)]);
  return stored && draftScope(stored) === draftScope(target) ? { ...stored, ...(target.promptId || target.source === 'saved' ? { task: target.task } : {}), ...(target.promptId ? { question: target.question } : {}) } : target;
}
export function savePracticeDraft(draft: PracticeDraft, storage: DraftStore = localStorage): void {
  const drafts = bank(storage);
  drafts[draftScope(draft)] = draft;
  storage.setItem(PROMPT_DRAFTS_KEY, JSON.stringify({ version: 1, drafts }));
  storage.setItem(DRAFT_KEY, JSON.stringify(draft));
}
export function finishPracticeDraft(previous: PracticeDraft, clean: PracticeDraft, storage: DraftStore = localStorage): void {
  const drafts = bank(storage);
  delete drafts[draftScope(previous)];
  drafts[draftScope(clean)] = clean;
  storage.setItem(PROMPT_DRAFTS_KEY, JSON.stringify({ version: 1, drafts }));
  storage.setItem(DRAFT_KEY, JSON.stringify(clean));
}
