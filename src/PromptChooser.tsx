import { useState } from 'react';
import { BookOpen, Check, FilePlus2, Search } from 'lucide-react';
import { practiceTaskType, promptTitle } from './model';
import type { Essay, PromptSelection, Task, WritingPrompt } from './model';
import { SavedPromptImage, StoredPromptImageField } from './PromptImageField';
import TaskFields, { CATEGORY_LABELS, TASK_LABELS } from './scoring/TaskFields';

type Props = {
  prompts: WritingPrompt[];
  essays: Essay[];
  task: Task;
  value: PromptSelection;
  onChange: (value: PromptSelection) => void;
  onImageReading: (reading: boolean) => void;
  disabled?: boolean;
  invalid?: boolean;
  prefix?: string;
  showLegend?: boolean;
};

export default function PromptChooser({ prompts, essays, task, value, onChange, onImageReading, disabled = false, invalid = false, prefix = 'practice', showLegend = true }: Props) {
  const [query, setQuery] = useState('');
  const { promptId, question, source, taskType: savedTaskType, category, imageId } = value;
  const selected = prompts.find(prompt => prompt.id === promptId);
  const saved = !!promptId || source === 'saved';
  const taskType = practiceTaskType(task, savedTaskType);
  const helpId = `${prefix}-prompt-help`;
  const matches = prompts.filter(prompt => prompt.task === task && prompt.question.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  function update(changes: Partial<PromptSelection>) {
    onChange({ promptId, question, source, taskType: savedTaskType, category, imageId, ...changes });
  }

  function setSource(source: 'new' | 'saved') {
    onChange({ promptId: null, question: '', source });
  }

  function versionCount(id: string) {
    const count = essays.filter(essay => essay.promptId === id).length;
    return `${count} ${count === 1 ? 'version' : 'versions'}`;
  }

  return <fieldset className="practice-prompt" disabled={disabled} aria-describedby={helpId}>
    <legend className={showLegend ? undefined : 'sr-only'}>Prompt for this essay <span className="prompt-required">Required</span></legend>
    <div className="prompt-modes" role="group" aria-label="Choose prompt source">
      <button type="button" aria-pressed={!saved} onClick={() => { if (saved) setSource('new'); }}><FilePlus2 size={16} aria-hidden="true" /> New prompt</button>
      <button type="button" aria-pressed={saved} onClick={() => { if (!saved) setSource('saved'); }}><BookOpen size={16} aria-hidden="true" /> Saved prompt</button>
    </div>
    {saved && selected && <div className="selected-prompt">
      <span className="prompt-task">Task {selected.task} <Check size={15} aria-hidden="true" /> Selected</span>
      <p>{selected.question}</p>
      <small>
        {TASK_LABELS[practiceTaskType(task, selected.taskType)]}
        {selected.category && selected.category !== 'auto' && ` · ${CATEGORY_LABELS[selected.category]}`}
      </small>
      {selected.imageId && !imageId ? <SavedPromptImage id={selected.imageId} /> : <StoredPromptImageField
        id={imageId} onChange={imageId => update({ imageId })} onReading={onImageReading} disabled={disabled}
        note={selected.imageId ? 'This prompt already has a saved image. Remove your draft image to use it.' : 'Saving will attach this image to the shared prompt.'} />}
      <div className="selected-prompt-footer">
        <span>{versionCount(selected.id)} saved</span>
        <button type="button" className="text-button" onClick={() => setSource('saved')}>Change prompt</button>
      </div>
    </div>}
    {saved && !selected && <div className="saved-prompt-picker">
      <label htmlFor={`${prefix}-prompt-search`}>Find a Task {task} prompt</label>
      <div className="prompt-search">
        <Search size={17} aria-hidden="true" />
        <input id={`${prefix}-prompt-search`} type="search" aria-invalid={invalid} aria-describedby={helpId}
          placeholder="Search saved prompts…" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <div className="saved-prompt-list" aria-label="Saved prompts">
        {matches.length ? matches.map(prompt => <button type="button" key={prompt.id}
          onClick={() => onChange({ promptId: prompt.id, question: prompt.question, source: 'saved' })}>
          <span>{promptTitle(prompt.question)}</span>
          <small>{versionCount(prompt.id)} · Task {prompt.task}</small>
        </button>) : <p>{query ? 'No matching prompts. Try another keyword or add a new prompt.' : 'No saved prompts for this task yet. Start with a new prompt.'}</p>}
      </div>
    </div>}
    {!saved && <>
      <TaskFields task={task} taskType={taskType} category={category}
        onTaskChange={taskType => update({ taskType, category: undefined })}
        onCategoryChange={category => update({ category })} />
      <StoredPromptImageField id={imageId} onChange={imageId => update({ imageId })} onReading={onImageReading} disabled={disabled}>
        <label className="prompt-question-label" htmlFor={`${prefix}-question`}>Daily writing prompt</label>
        <textarea id={`${prefix}-question`} value={question} maxLength={12_000} rows={4}
          onChange={event => update({ question: event.target.value })}
          placeholder="Paste the full question and all task instructions…" aria-invalid={invalid} aria-describedby={helpId} lang="en" />
      </StoredPromptImageField>
    </>}
    <p id={helpId} className={invalid ? 'prompt-error' : 'prompt-help'}>
      {invalid ? 'Choose or enter the prompt before saving this version.'
        : selected ? 'Your next submission becomes a new version of this prompt. Earlier versions stay unchanged.'
        : 'One prompt can have many versions. Include all instructions; use the saved prompt when you write again.'}
    </p>
  </fieldset>;
}
