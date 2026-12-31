import { describe, expect, it } from 'vitest';
import { createProgress } from '../model';
import type { Essay, WritingPrompt } from '../model';
import { blankPractice } from '../practiceDrafts';
import { mergeBackup, readBackupFile } from './importBackup';
import { emptyDrafts } from './workspace';

const day = '2026-12-31';
const date = `${day}T09:00:00+07:00`;
const prompt: WritingPrompt = { id: 'prompt-a', question: 'Discuss online courses.', task: 2, createdAt: date };
const essay: Essay = { id: 'version-a', title: 'First draft', text: 'Online courses offer flexibility.', task: 2, words: 4, date, rewarded: true, promptId: prompt.id, versionNumber: 1 };
const blank = createProgress(false, day);

describe('account backup import', () => {
  it('restores legacy writing and earned progress without counting demo pieces', async () => {
    const demo = createProgress(true, day);
    const source = await readBackupFile(JSON.stringify({ ...demo, version: 1, essays: [...demo.essays, essay] }));
    const restored = await mergeBackup(blank, emptyDrafts, source);
    expect(restored?.progress.essays).toEqual([{ ...essay, promptId: undefined, versionNumber: undefined }]);
    expect(restored?.progress.pieces).toBe(1);
    expect(restored?.progress.demo).toBe(false);
  });

  it('preserves both prompt edits and essay versions with the same IDs', async () => {
    const cloud = { ...blank, prompts: [prompt], essays: [essay], pieces: 1, lastRewardDay: day };
    const edited = { ...prompt, question: 'Discuss the cost of online courses.' };
    const revision = { ...essay, text: 'Online courses can reduce commuting costs.' };
    const source = await readBackupFile(JSON.stringify({ ...blank, prompts: [edited], essays: [revision], pieces: 1 }));
    const restored = (await mergeBackup(cloud, emptyDrafts, source))!;
    expect(restored.progress.prompts.map(item => item.question)).toEqual([prompt.question, edited.question]);
    expect(restored.progress.essays.map(item => item.text)).toEqual([essay.text, revision.text]);
    expect(restored.progress.essays[1].promptId).toBe(restored.progress.prompts[1].id);
    expect(restored.progress.pieces).toBe(1);
    expect(restored.progress.essays.filter(item => item.rewarded)).toHaveLength(1);
    await expect(mergeBackup(restored.progress, restored.drafts, source)).resolves.toBeNull();
  });

  it('retains the cloud draft and recovers a local draft for the same prompt', async () => {
    const progress = { ...blank, prompts: [prompt] };
    const cloudDraft = { ...blankPractice(2, prompt.id, prompt.question), text: 'Cloud notes' };
    const localDraft = { ...cloudDraft, text: 'Browser notes' };
    const cloudDrafts = { ...emptyDrafts, latest: JSON.stringify(cloudDraft) };
    const source = await readBackupFile(JSON.stringify({ ...progress, writingDrafts: { ...emptyDrafts, latest: JSON.stringify(localDraft) } }));
    const restored = (await mergeBackup(progress, cloudDrafts, source))!;
    expect(JSON.parse(restored.drafts.latest!)).toEqual(cloudDraft);
    expect(restored.drafts.recovered).toEqual([localDraft]);
    expect(restored.conflicts).toBe(1);
  });
});
