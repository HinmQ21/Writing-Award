import { createProgress, dayKey, parseProgress } from '../model';
import type { Progress, WritingPrompt, Essay } from '../model';
import { draftScope, parseDraft } from '../practiceDrafts';
import type { PracticeDraft } from '../practiceDrafts';
import { loadPromptImage, uploadAccountImage } from '../promptImages';
import type { TaskImage } from '../scoring/types';
import { emptyDrafts, readDraftBackup } from './workspace';
import type { CloudWorkspace, DraftBackup } from './workspace';
import { STORAGE_KEY } from '../model';

type ImportSource = { progress: Progress; drafts: PracticeDraft[]; images: Record<string, TaskImage>; missing: string[] };

function getDrafts(backup: DraftBackup): PracticeDraft[] {
  const bank: unknown = JSON.parse(backup.byPrompt || 'null')?.drafts;
  const entries = bank && typeof bank === 'object' ? Object.values(bank) : [];
  const unique = new Map<string, PracticeDraft>();
  for (const raw of [...entries, JSON.parse(backup.latest || 'null')]) {
    const draft = parseDraft(raw);
    if (draft && (draft.text.trim() || draft.name.trim() || (!draft.promptId && draft.question.trim()) || draft.imageId)) unique.set(draftScope(draft), draft);
  }
  return [...unique.values()];
}

function selectRealData(progress: Progress, drafts: PracticeDraft[]): Progress {
  const essays = progress.essays.filter(essay => !essay.sample);
  const linked = new Set([...essays, ...drafts].map(item => item.promptId));
  const prompts = progress.prompts.filter(prompt => !prompt.id.startsWith('sample-') || linked.has(prompt.id));
  if (!progress.demo) return { ...progress, essays, prompts };
  const earned = [...new Set(essays.filter(essay => essay.rewarded).map(essay => dayKey(new Date(essay.date))))].sort();
  let streak = 0;
  for (let index = earned.length - 1; index >= 0; index--) {
    if (index + 1 < earned.length && (Date.parse(earned[index + 1]) - Date.parse(earned[index])) !== 86_400_000) break;
    streak++;
  }
  return { ...createProgress(false), prompts, essays, pieces: Math.min(63, earned.length), streak, sound: progress.sound, lastRewardDay: earned.at(-1) ?? null, evaluatedDay: null };
}

async function collect(progress: Progress, backup: DraftBackup, getImage: (id: string) => Promise<TaskImage | undefined>): Promise<ImportSource> {
  const drafts = [...getDrafts(backup), ...(backup.recovered ?? []).map(parseDraft).filter((draft): draft is PracticeDraft => !!draft)];
  const real = selectRealData(progress, drafts);
  const ids = new Set([...real.prompts, ...drafts].map(item => item.imageId).filter((id): id is string => Boolean(id)));
  const images: ImportSource['images'] = Object.create(null);
  const missing: string[] = [];
  for (const id of ids) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('The backup contains an invalid image ID.');
    const image = await getImage(id).catch(() => undefined);
    if (image) images[id] = image;
    else missing.push(id);
  }
  return { progress: real, drafts, images, missing };
}

export function readBrowserBackup() {
  const raw = localStorage.getItem(STORAGE_KEY);
  return collect(raw ? parseProgress(raw) : createProgress(false), readDraftBackup(localStorage), loadPromptImage);
}

export function readBackupFile(raw: string) {
  const backup = JSON.parse(raw);
  const files = backup.promptImages;
  return collect(parseProgress(raw), backup.writingDrafts ?? emptyDrafts,
    async id => files && Object.hasOwn(files, id) ? files[id] : undefined);
}

async function fingerprint(value: unknown): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function mergeBackup(cloud: Progress, cloudDrafts: DraftBackup, source: ImportSource) {
  // Exclude the day the browser was opened. The same old material should import once.
  const receipt = await fingerprint({ prompts: source.progress.prompts, essays: source.progress.essays, drafts: source.drafts, images: Object.keys(source.images).sort(), pieces: source.progress.pieces });
  if (cloud.importedBackups?.includes(receipt)) return null;
  const prompts = new Map(cloud.prompts.map(prompt => [prompt.id, prompt]));
  const essays = new Map(cloud.essays.map(essay => [essay.id, essay]));
  const remapped = new Map<string, string>();
  const occupied = new Map<string, Set<number>>();
  for (const essay of cloud.essays) {
    if (essay.promptId && essay.versionNumber) {
      if (!occupied.has(essay.promptId)) occupied.set(essay.promptId, new Set());
      occupied.get(essay.promptId)!.add(essay.versionNumber);
    }
  }
  for (const item of source.progress.prompts) {
    const existing = prompts.get(item.id);
    const differs = existing && (existing.question !== item.question || existing.imageId !== item.imageId || existing.task !== item.task || existing.taskType !== item.taskType || existing.category !== item.category);
    const id = differs ? `import-${await fingerprint(item)}` : item.id;
    remapped.set(item.id, id);
    if (!prompts.has(id)) prompts.set(id, { ...item, id } satisfies WritingPrompt);
  }
  for (const item of [...source.progress.essays].reverse()) {
    const { promptId: oldPromptId, versionNumber: oldVersion, ...original } = item;
    const promptId = oldPromptId ? remapped.get(oldPromptId) : undefined;
    const existing = essays.get(item.id);
    if (existing && existing.text === item.text && existing.title === item.title && existing.promptId === promptId) continue;
    const id = existing ? `import-${await fingerprint([item, promptId])}` : item.id;
    if (essays.has(id)) continue;
    const next: Essay = { ...original, id };
    if (promptId) {
      const taken = occupied.get(promptId) ?? new Set<number>();
      next.promptId = promptId;
      next.versionNumber = oldVersion && !taken.has(oldVersion) ? oldVersion : 1 + Math.max(0, ...taken);
      taken.add(next.versionNumber);
      occupied.set(promptId, taken);
    }
    essays.set(id, next);
  }

  const existingDrafts = new Map(getDrafts(cloudDrafts).map(draft => [draftScope(draft), draft]));
  const recovered = [...(cloudDrafts.recovered ?? [])];
  for (const original of source.drafts) {
    const draft = { ...original, promptId: remapped.get(original.promptId ?? '') ?? null };
    const scope = draftScope(draft);
    const current = existingDrafts.get(scope);
    if (!current) existingDrafts.set(scope, draft);
    else if (JSON.stringify(current) !== JSON.stringify(draft) && !recovered.some(item => JSON.stringify(item) === JSON.stringify(draft))) recovered.push(draft);
  }
  const firstDraft = existingDrafts.values().next().value;
  const preferred = getDrafts(cloudDrafts).length ? cloudDrafts.latest : null;
  const mergedDrafts: DraftBackup = {
    latest: preferred ?? (firstDraft ? JSON.stringify(firstDraft) : null),
    byPrompt: JSON.stringify({ version: 1, drafts: Object.fromEntries(existingDrafts) }),
    recovered,
  };

  const confirmedDays = new Set<string>();
  const rows = [...essays.values()].map(essay => {
    if (!essay.rewarded) return essay;
    const day = dayKey(new Date(essay.date));
    if (confirmedDays.has(day)) return { ...essay, rewarded: false };
    confirmedDays.add(day);
    return essay;
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const isNew = !cloud.essays.length && !cloud.pieces && !cloud.importedBackups?.length;
  const baseline = isNew ? source.progress : cloud;
  const merged: Progress = {
    ...baseline, demo: false, prompts: [...prompts.values()], essays: rows,
    pieces: Math.min(63, Math.max(baseline.pieces, confirmedDays.size)),
    lastRewardDay: [baseline.lastRewardDay, source.progress.lastRewardDay].filter((day): day is string => !!day).sort().at(-1) ?? null,
    importedBackups: [...(cloud.importedBackups ?? []), receipt],
  };
  return { progress: parseProgress(JSON.stringify(merged)), drafts: mergedDrafts, conflicts: recovered.length - (cloudDrafts.recovered?.length ?? 0) };
}

export async function applyImport(workspace: CloudWorkspace, source: ImportSource) {
  const merged = await mergeBackup(workspace.progress, workspace.readDrafts(), source);
  if (!merged) return null;
  for (const [id, image] of Object.entries(source.images)) await uploadAccountImage(workspace.id, id, image);
  await workspace.importBackup(merged.progress, merged.drafts);
  return merged;
}
