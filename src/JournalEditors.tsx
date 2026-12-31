import { useContext, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { practiceTaskType, wordCount } from './model';
import type { Essay, PromptDetails, WritingPrompt } from './model';
import { deletePromptImage, PromptImageOwner } from './promptImages';
import { StoredPromptImageField } from './PromptImageField';
import TaskFields from './scoring/TaskFields';

export function EditWriting({ essay, onSave, onCancel }: { essay: Essay; onSave: (original: Essay, text: string) => Promise<void>; onCancel: () => void }) {
  const [original] = useState(essay);
  const [text, setText] = useState(essay.text);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const words = wordCount(text);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try { await onSave(original, text); }
    catch (err) { setError((err as Error).message); }
    finally { setSaving(false); }
  }
  return <form className="journal-edit-form" onSubmit={submit}>
    <label className="journal-edit-label" htmlFor="edit-saved-writing">Saved writing</label>
    <textarea id="edit-saved-writing" rows={10} value={text} maxLength={100_000} autoFocus
      onChange={event => { setText(event.target.value); setError(''); }} />
    <p className="prompt-help">{words} words · Changes apply to this version.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>
      <button className="button primary" type="submit" disabled={saving || text.trim() === original.text || !words}>Save writing changes</button>
    </div>
  </form>;
}

export function EditPrompt({ prompt, onSave, onCancel }: {
  prompt: WritingPrompt; onSave: (original: WritingPrompt, details: PromptDetails & { question: string }) => Promise<void>; onCancel: () => void;
}) {
  const owner = useContext(PromptImageOwner);
  const [details, setDetails] = useState(() => ({ ...prompt, taskType: practiceTaskType(prompt.task, prompt.taskType) }));
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const stagedImage = useRef<string | undefined>(undefined);
  useEffect(() => {
    return () => {
      if (!owner && stagedImage.current) void deletePromptImage(stagedImage.current).catch(() => {});
    };
  }, [owner]);

  function changeImage(imageId?: string) {
    if (!owner && stagedImage.current) void deletePromptImage(stagedImage.current).catch(() => {});
    stagedImage.current = imageId;
    setDetails(current => ({ ...current, imageId }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (reading || saving) return;
    setSaving(true);
    try {
      const save = onSave(prompt, details);
      const committedImage = stagedImage.current;
      stagedImage.current = undefined;
      try { await save; } catch (err) { stagedImage.current = committedImage; throw err; }
      if (!owner && prompt.imageId && details.imageId !== prompt.imageId) void deletePromptImage(prompt.imageId).catch(() => {});
    } catch (err) { setError((err as Error).message); }
    finally { setSaving(false); }
  }

  return <form className="journal-edit-form edit-prompt-form" onSubmit={submit}>
    <p className="dialog-intro">Changes to this prompt, its type and image apply to all versions under it.</p>
    <TaskFields task={prompt.task} taskType={details.taskType} category={details.category}
      onTaskChange={taskType => setDetails(current => ({ ...current, taskType, category: undefined }))}
      onCategoryChange={category => setDetails(current => ({ ...current, category }))} />
    <StoredPromptImageField id={details.imageId} onChange={changeImage} onReading={setReading}>
      <label className="journal-edit-label" htmlFor="edit-saved-prompt">Writing prompt</label>
      <textarea id="edit-saved-prompt" rows={4} value={details.question} maxLength={12_000}
        onChange={event => { setDetails({ ...details, question: event.target.value }); setError(''); }} />
    </StoredPromptImageField>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>
      <button className="button primary" type="submit" disabled={reading || saving || !wordCount(details.question)}>Save prompt changes</button>
    </div>
  </form>;
}
