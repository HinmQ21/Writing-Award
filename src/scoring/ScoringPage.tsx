import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowRight, BookOpen, BookOpenCheck, Check, CheckCheck, ChevronDown, Download, FileText, Info, MessageSquareQuote, NotebookPen, Pencil, ScanText, ShieldCheck, Upload } from 'lucide-react';
import { readEssayFile, UPLOAD_ACCEPT } from '../uploads';
import TaskFields, { CATEGORY_LABELS, TASK_LABELS } from './TaskFields';
import { PromptImageField, PromptImagePreview, useStoredPromptImage } from '../PromptImageField';
import { readPracticeDraft } from '../practiceDrafts';
import type { DraftStore } from '../practiceDrafts';
import CorrectionsPanel from './CorrectionsPanel';
import type { CorrectionsResult, ReviewPassage } from './corrections';
import { displayDate, essaySource, practiceTaskType } from '../model';
import type { Essay, ScoringEssay, WritingPrompt } from '../model';
import { countWords, criterionKeys, IMAGE_TYPES, normalizeCategory, TASK_TYPES } from './types';
import type { CriterionKey, ScoringInput, ScoringResult, TaskType } from './types';
import { submitCorrections, submitScoring } from './client';
import './scoring.css';

const DRAFT = 'writing-award:scoring-draft:v1';
const CRITERIA: Record<CriterionKey, { name: string; description: string; short: string }> = {
  task_achievement: { name: 'Task Achievement', description: 'Task fulfillment', short: 'TA' },
  task_response: { name: 'Task Response', description: 'Content & development', short: 'TR' },
  coherence_cohesion: { name: 'Coherence & Cohesion', description: 'Coherence & cohesion', short: 'CC' },
  lexical_resource: { name: 'Lexical Resource', description: 'Vocabulary', short: 'LR' },
  grammatical_range_accuracy: { name: 'Grammatical Range & Accuracy', description: 'Grammatical range & accuracy', short: 'GRA' },
};
const STATUS_LABELS = { scored: 'Evidence verified', partial: 'Partial evaluation', needs_input: 'More info needed', review_required: 'Needs review' };
const blankInput = (): ScoringInput => ({ task_type: 'academic_task_2', question_category: 'auto', question: '', essay: '', task_image: null, rubric_version: 'ielts_official_v1' });
type ScoringSource = Pick<ScoringEssay, 'task' | 'taskType' | 'category' | 'question' | 'text' | 'imageId'> & { id?: string };

function inputFromEssay(source: ScoringSource): ScoringInput {
  const taskType = practiceTaskType(source.task, source.taskType);
  return {
    ...blankInput(),
    task_type: taskType,
    question_category: normalizeCategory(taskType, source.category),
    question: source.question ?? '',
    essay: source.text,
  };
}

function initialDraft(draftKey: string, prefill?: ScoringEssay | null): { input: ScoringInput; imageId?: string; sourceId?: string } {
  // An explicit journal selection should always reflect the current saved version.
  if (prefill) return { input: inputFromEssay(prefill), imageId: prefill.imageId, sourceId: prefill.id };
  const empty = blankInput();
  try {
    const stored = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
    if (stored && TASK_TYPES.includes(stored.task_type) && typeof stored.question === 'string' && typeof stored.essay === 'string') {
      return {
        imageId: typeof stored.imageId === 'string' ? stored.imageId : undefined,
        sourceId: typeof stored.prefill_id === 'string' ? stored.prefill_id : undefined,
        input: {
          ...empty,
          task_type: stored.task_type,
          question_category: normalizeCategory(stored.task_type, stored.question_category),
          question: stored.question.slice(0, 12_000),
          essay: stored.essay.slice(0, 100_000),
          task_image: IMAGE_TYPES.includes(stored.task_image?.mime_type) && typeof stored.task_image.data === 'string' ? stored.task_image : null,
        },
      };
    }
  } catch { /* Start with an editable empty draft if session storage is unavailable. */ }
  return { input: empty };
}
function exportResult(result: ScoringResult, corrections: CorrectionsResult | null) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(corrections ? { ...result, corrections } : result, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `ielts-writing-${result.request_id}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function MarkedEssay({ text, quote, passage }: { text: string; quote: string; passage: ReviewPassage | null }) {
  const anchored = passage && text.slice(passage.start, passage.end) === passage.text ? passage : null;
  const index = anchored ? anchored.start : quote ? text.indexOf(quote) : -1;
  const end = anchored ? anchored.end : index + quote.length;
  const mark = useRef<HTMLElement>(null);
  useEffect(() => { if (quote || passage) mark.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' }); }, [quote, passage]);
  return <article className="scoring-original" lang="en">{index < 0 ? text : <>{text.slice(0, index)}<mark ref={mark}>{text.slice(index, end)}</mark>{text.slice(end)}</>}</article>;
}

export default function ScoringPage({ prefill, essays = [], prompts = [], draftStore, accountId }: { prefill?: ScoringEssay | null; essays?: Essay[]; prompts?: WritingPrompt[]; draftStore?: DraftStore; accountId?: string }) {
  const [picker, setPicker] = useState(false);
  const [journalQuery, setJournalQuery] = useState('');
  const [journalTask, setJournalTask] = useState(0);
  const journalMatches = essays.filter(essay => (!journalTask || essay.task === journalTask) && `${prompts.find(prompt => prompt.id === essay.promptId)?.question ?? ''} ${essay.title} ${essay.text} Version ${essay.versionNumber ?? ''}`.toLocaleLowerCase().includes(journalQuery.toLocaleLowerCase().trim()));
  const draftKey = accountId ? `${DRAFT}:${accountId}` : DRAFT;
  const [initial] = useState(() => initialDraft(draftKey, prefill));
  const [input, setInput] = useState(initial.input);
  const [sourceId, setSourceId] = useState(initial.sourceId);
  const [imageId, setImageId] = useState(initial.imageId);
  const savedImage = useStoredPromptImage(imageId);
  const [result, setResult] = useState<ScoringResult | null>(null);
  const [submitted, setSubmitted] = useState<ScoringInput | null>(null);
  const [editing, setEditing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [essayReading, setReading] = useState(false);
  const [imageReading, setImageReading] = useState(false);
  const reading = essayReading || imageReading || savedImage.loading;
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<string[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [selected, setSelected] = useState<CriterionKey | null>('task_response');
  const [quote, setQuote] = useState('');
  const [passage, setPassage] = useState<ReviewPassage | null>(null);
  const [corrections, setCorrections] = useState<CorrectionsResult | null>(null);
  const [correctionsBusy, setCorrectionsBusy] = useState(false);
  const [correctionsError, setCorrectionsError] = useState('');
  const [correctionsNotice, setCorrectionsNotice] = useState('');
  const [feedbackView, setFeedbackView] = useState<'assessment' | 'corrections'>('assessment');
  const [fileNotice, setFileNotice] = useState('');
  const [storageNotice, setStorageNotice] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const reviewController = useRef<AbortController | null>(null);
  const previousCorrections = useRef<CorrectionsResult | null>(null);
  const uploadController = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLHeadingElement>(null);
  const words = countWords(input.essay), minimum = input.task_type.endsWith('_1') ? 150 : 250;
  function beginEditing() {
    setEditing(true); setQuote(''); setPassage(null);
    requestAnimationFrame(() => { const heading = document.getElementById('scoring-input-title'); heading?.focus({ preventScroll: true }); heading?.scrollIntoView({ block: 'start', behavior: 'instant' }); });
  }
  useEffect(() => {
    const check = new AbortController();
    void fetch('/api/score', { signal: check.signal }).then(r => r.json()).then(data => { if (typeof data.configured === 'boolean') setConfigured(data.configured); }).catch(() => {});
    return () => { check.abort(); controller.current?.abort(); reviewController.current?.abort(); uploadController.current?.abort(); };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      try { sessionStorage.setItem(draftKey, JSON.stringify({ ...input, prefill_id: sourceId, imageId })); }
      catch { setStorageNotice('Couldn\'t save the draft locally. Please keep a backup before closing this page.'); }
    }, 350);
    return () => clearTimeout(timer);
  }, [input, sourceId, imageId, draftKey]);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setElapsed(s => s + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  function change<K extends keyof ScoringInput>(key: K, value: ScoringInput[K]) {
    setInput(old => ({ ...old, [key]: value }));
    setInvalid(old => old.filter(name => name !== key)); setError('');
  }
  function changeTask(task: TaskType) {
    setInput(old => ({ ...old, task_type: task, question_category: normalizeCategory(task) }));
    setError('');
  }
  async function importEssay(file?: File) {
    if (!file || busyRef.current) return;
    uploadController.current?.abort(); const upload = new AbortController(); uploadController.current = upload;
    setReading(true); setError('');
    try { const text = await readEssayFile(file, upload.signal); if (!upload.signal.aborted) { change('essay', text); setFileNotice(`Read ${file.name}. You can edit your content before grading.`); } }
    catch (err) { if (!upload.signal.aborted) setError(err instanceof Error ? err.message : 'Could not read the essay file.'); }
    finally { if (uploadController.current === upload) { setReading(false); if (fileRef.current) fileRef.current.value = ''; } }
  }
  async function runCorrections(snapshot: ScoringInput) {
    reviewController.current?.abort();
    const abort = new AbortController();
    reviewController.current = abort;
    setCorrections(null);
    setCorrectionsBusy(true);
    setCorrectionsError('');
    setCorrectionsNotice('');
    try {
      const review = await submitCorrections(snapshot, abort.signal);
      if (abort.signal.aborted) return;
      setCorrections(review);
    } catch (err) {
      if (!abort.signal.aborted) {
        setCorrectionsError(err instanceof Error ? err.message : 'Could not review this essay. Please try again.');
      }
    } finally {
      if (reviewController.current === abort) {
        reviewController.current = null;
        setCorrectionsBusy(false);
      }
    }
  }
  function stopCorrections() {
    reviewController.current?.abort();
    reviewController.current = null;
    setCorrectionsBusy(false);
    setCorrectionsNotice('Review stopped. Your band assessment and essay are unchanged.');
  }
  // A failed or stopped grading keeps the previous result on screen, so its own corrections must come back with it.
  function discardParallelReview() {
    reviewController.current?.abort();
    reviewController.current = null;
    setCorrectionsBusy(false);
    setCorrectionsError('');
    setCorrectionsNotice('');
    setCorrections(previousCorrections.current);
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busyRef.current || reading) return;
    const fields = [!input.question.trim() && 'question', !input.essay.trim() && 'essay'].filter(Boolean) as string[];
    if (fields.length) { setInvalid(fields); setError('Please add both the prompt and your essay so Capy has enough to work with!'); requestAnimationFrame(() => errorRef.current?.focus()); return; }
    busyRef.current = true; setBusy(true); setElapsed(0); setError(''); setInvalid([]);
    const abort = new AbortController(); controller.current = abort;
    const snapshot = structuredClone({ ...input, task_image: input.task_image ?? savedImage.image ?? null });
    // Run grading and diagnostic corrections independently in parallel.
    previousCorrections.current = corrections;
    void runCorrections(snapshot);
    try {
      const response = await submitScoring(snapshot, abort.signal);
      if (abort.signal.aborted) return;
      setResult(response); setSubmitted(snapshot); setSelected(criterionKeys(snapshot.task_type)[0]); setQuote(''); setPassage(null); setFeedbackView('assessment'); setEditing(false);
      requestAnimationFrame(() => resultsRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      if (!abort.signal.aborted) {
        discardParallelReview();
        setError(err instanceof Error ? err.message : 'Couldn\'t grade this essay. Please try again.');
        requestAnimationFrame(() => errorRef.current?.focus());
      }
    }
    finally { if (controller.current === abort) { busyRef.current = false; setBusy(false); } }
  }
  function loadSource(source: ScoringSource) {
    setInput(inputFromEssay(source));
    setSourceId(source.id || undefined);
    setImageId(source.imageId);
    setPicker(false);
    setError('');
    setInvalid([]);
  }

  function usePracticeDraft() {
    const draft = readPracticeDraft(draftStore);
    if (!draft.text.trim()) {
      setFileNotice('No drafts in your writing journal yet. Feel free to paste or upload an essay.');
      return;
    }
    const prompt = prompts.find(item => item.id === draft.promptId);
    const taskType = prompt?.taskType ?? draft.taskType;
    loadSource({
      text: draft.text, task: draft.task,
      taskType, category: prompt ? prompt.category : draft.category,
      question: prompt?.question ?? draft.question, imageId: prompt?.imageId ?? draft.imageId,
    });
    setFileNotice('Loaded the practice draft. Check the prompt details before grading.');
  }
  const image = submitted?.task_image;
  return <div className="scoring-page">
    <div className="scoring-intro"><span className="scoring-intro-icon"><BookOpenCheck size={22} aria-hidden="true" /></span><p>A clearer perspective on your writing.<br /><strong>4 IELTS criteria · Feedback backed by evidence from your original text.</strong></p></div>
    <div className={`scoring-workspace ${result && !editing ? 'is-reviewing' : ''}`}>
      <section className="scoring-paper" aria-labelledby="scoring-input-title">
        <div className="scoring-section-heading"><h2 id="scoring-input-title" tabIndex={-1}>{editing ? 'Your essay' : 'Compare with original'}</h2>{!editing && <button className="button secondary" onClick={beginEditing}><Pencil size={15} aria-hidden="true" /> Edit & re-grade</button>}</div>
        {editing ? <form onSubmit={submit} noValidate aria-busy={busy || reading}>
          {configured === false && <div className="scoring-notice"><Info size={18} aria-hidden="true" /><p>Grading service is disabled. Please configure GEMINI_API_KEY on the server and restart the app.</p></div>}
          {error && <div ref={errorRef} className="scoring-error" tabIndex={-1} role="alert"><strong>Unable to grade essay</strong><p>{error}</p>{invalid.map(field => <a key={field} href={`#scoring-${field}`} onClick={e => { e.preventDefault(); document.getElementById(`scoring-${field}`)?.focus(); }}>Add {field === 'question' ? 'the prompt' : 'your essay'} <ArrowRight size={14} aria-hidden="true" /></a>)}</div>}
          <fieldset disabled={busy || reading} className="scoring-fields">
            <div className="scoring-sources">
              <div className="scoring-journal-picker"><button type="button" className="button secondary" aria-expanded={picker} onClick={() => setPicker(!picker)}><NotebookPen size={17} aria-hidden="true" /> Select from journal <ChevronDown size={16} aria-hidden="true" /></button>{picker && <div><label><span className="sr-only">Find an entry in your journal to grade</span><input type="search" value={journalQuery} onChange={event => setJournalQuery(event.target.value)} placeholder="Search by title or content…" /></label><div className="journal-picker-filters" aria-label="Filter journal entries">{[0, 1, 2].map(task => <button type="button" key={task} aria-pressed={journalTask === task} onClick={() => setJournalTask(task)}>{task ? `Task ${task}` : 'All entries'}</button>)}</div><p className="scoring-help">Selecting a version loads its original text and saved prompt, when available. Check the exam type and add any required image. Your journal stays unchanged.</p><div className="journal-picker-list">{journalMatches.length ? journalMatches.map(essay => <button type="button" key={essay.id} onClick={() => {
                loadSource(essaySource(essay, { prompts }));
                setFileNotice(`Selected “${essay.title}”. Check the original prompt and exam type before grading.`);
                requestAnimationFrame(() => document.getElementById('scoring-question')?.focus());
               }}><FileText size={18} aria-hidden="true" /><span><strong>{essay.versionNumber ? `Version ${essay.versionNumber} · ` : ''}{essay.title}</strong><small>Task {essay.task} · {essay.words} words · {displayDate(essay.date)}{essay.sample ? ' · Sample essay' : ''}</small></span><ArrowRight size={17} aria-hidden="true" /></button>) : <p className="scoring-help">{essays.length ? 'No matching essays found. Try another keyword or select All entries.' : 'Your journal is empty. You can paste or upload your essay below.'}</p>}</div></div>}</div>
              <button className="text-button scoring-take-draft" type="button" onClick={usePracticeDraft}><NotebookPen size={15} aria-hidden="true" /> Get draft from writing corner</button>
            </div>
            <section className="writing-form-prompt scoring-form-prompt" aria-labelledby="scoring-prompt-title">
              <div className="writing-form-heading">
                <h3 id="scoring-prompt-title"><BookOpen size={18} aria-hidden="true" /> Prompt details</h3>
              </div>
              <TaskFields taskType={input.task_type} category={input.question_category} onTaskChange={changeTask}
                onCategoryChange={category => change('question_category', category)} />
              <PromptImageField value={input.task_image ?? savedImage.image} loading={savedImage.loading} missing={savedImage.missing}
                disabled={busy || essayReading} onReading={setImageReading} onChange={taskImage => {
                  setImageId(undefined);
                  change('task_image', taskImage);
                }}
                note={input.task_type === 'academic_task_1' ? "Without an image, we can still give language feedback, but full Task Achievement and overall band scores won't be available." : undefined}>
                <label className="scoring-field" htmlFor="scoring-question">Writing prompt <span className="scoring-field-hint">Include all prompt instructions</span></label>
                <textarea id="scoring-question" className="scoring-question" lang="en" rows={4} value={input.question} maxLength={12_000}
                  onChange={e => change('question', e.target.value)} placeholder="Paste your IELTS Writing prompt here…"
                  aria-invalid={invalid.includes('question')} aria-describedby={invalid.includes('question') ? 'question-error' : undefined} />
                {invalid.includes('question') && <p className="scoring-field-error" id="question-error">Please enter a prompt to grade.</p>}
              </PromptImageField>
            </section>
            <section className="writing-form-response scoring-form-response" aria-labelledby="scoring-response-title">
              <div className="writing-form-heading">
                <h3 id="scoring-response-title"><FileText size={18} aria-hidden="true" /> Your writing</h3>
                <button className="text-button" type="button" onClick={() => fileRef.current?.click()}><Upload size={15} aria-hidden="true" /> Upload essay</button>
              </div>
              <label className="sr-only" htmlFor="scoring-essay">Original essay</label>
              <div className="scoring-editor"><textarea id="scoring-essay" lang="en" spellCheck={false} rows={11} value={input.essay} maxLength={100_000} onChange={e => change('essay', e.target.value)} placeholder="Write or paste your English essay…" aria-invalid={invalid.includes('essay')} aria-describedby="scoring-word-count scoring-word-note" /><div className="scoring-editor-footer"><span><FileText size={13} aria-hidden="true" /> Original essay preserved</span><span id="scoring-word-count"><strong>{words}</strong> words <span>/ suggested {minimum}+</span></span></div></div>
              {invalid.includes('essay') && <p className="scoring-field-error">Please enter an essay to evaluate.</p>}
              <p className="scoring-help" id="scoring-word-note">{words > 0 && words < minimum ? `This essay is under ${minimum} words. You can still grade it; word count doesn't automatically trigger a fixed penalty.` : 'Word (.docx), TXT, Markdown · up to 5 MB. Evaluating the original text only, no rewriting.'}</p>
              {fileNotice && <p className="scoring-file-notice" role="status">{fileNotice}</p>}
            </section>
          </fieldset>
          <input ref={fileRef} type="file" className="sr-only" tabIndex={-1} accept={UPLOAD_ACCEPT} aria-label="Upload essay to grade" disabled={busy || reading} onChange={e => void importEssay(e.target.files?.[0])} />
          <div className="scoring-submit-area"><button className="button primary scoring-submit" type="submit" disabled={busy || reading || configured === false}>{busy ? <><span className="spinner" /> Grading essay...</> : reading ? 'Reading file...' : <><BookOpenCheck size={19} aria-hidden="true" /> Score IELTS essay <ArrowRight size={18} aria-hidden="true" /></>}</button>{busy && <button type="button" className="text-button" onClick={() => { controller.current?.abort(); discardParallelReview(); setBusy(false); busyRef.current = false; setFileNotice('Stopped waiting for results. Your draft is still here.'); }}>Stop waiting</button>}<p className="scoring-privacy"><ShieldCheck size={14} aria-hidden="true" /><span>During grading and the correction review, the prompt, essay, and image are sent to Gemini or the GLM fallback. Results are estimated bands, not official IELTS scores.</span></p>{storageNotice && <p className="scoring-help" role="status">{storageNotice}</p>}</div>
        </form> : submitted && <div className="scoring-source">
          <div className="scoring-source-meta"><span>{TASK_LABELS[submitted.task_type]}</span><span>{countWords(submitted.essay)} words</span></div>
          <details className="scoring-source-question">
            <summary>Original prompt <ChevronDown size={16} aria-hidden="true" /></summary>
            <p lang="en">{submitted.question}</p>
            {image && <PromptImagePreview image={image} />}
          </details>
          <section className="writing-form-response" aria-labelledby="scoring-original-title">
            <div className="writing-form-heading"><h3 id="scoring-original-title"><FileText size={18} aria-hidden="true" /> Your writing</h3></div>
            <p className="scoring-source-hint"><ScanText size={15} aria-hidden="true" /> Select a quote in the feedback to view it in the essay.</p>
            <MarkedEssay text={submitted.essay} quote={quote} passage={passage} />
          </section>
        </div>}
      </section>
      <aside className="scoring-feedback" aria-label="IELTS grading results">
        {busy ? <div className="scoring-wait" role="status"><img src="/capy-scholar.png" alt="" width="112" height="112" /><h2>Reading every single word.</h2><p>The prompt is analyzed and the essay is graded on 4 criteria with evidence. Corrections are checked at the same time and may arrive a little later.</p><div className="scoring-wait-line"><span className="spinner" /><span>Processing · {elapsed} seconds</span></div><small>Grading may take a bit longer when extra checks are needed. You can stop waiting and keep your draft.</small></div> : result ? <div className="scoring-result">
          <div className="scoring-section-heading"><h2 ref={resultsRef} tabIndex={-1}>Feedback for you</h2><button className="icon-button" aria-label="Download JSON grading results" onClick={() => exportResult(result, corrections)}><Download size={18} aria-hidden="true" /></button></div>
          {editing && <p className="scoring-notice">These are results from the previous grading session. Submit again to get feedback on your latest edits.</p>}
          <div className={`scoring-verdict ${result.status === 'scored' ? 'is-scored' : ''}`}><div><p>Estimated IELTS Band</p><strong>{result.estimated_overall_band === null ? '—' : result.estimated_overall_band.toFixed(1)}<span> / 9</span></strong></div><span className="scoring-status">{result.status === 'scored' ? <CheckCheck size={16} aria-hidden="true" /> : <Info size={16} aria-hidden="true" />}{STATUS_LABELS[result.status]}</span></div>
          <p className="scoring-band-note">{result.status === 'scored' ? 'Average of 4 criteria, rounded to the nearest 0.5 band. Each criterion carries a 25% weight.' : 'Overall band is shown only when all 4 criteria have been fully evaluated and verified.'}</p>
          <div className="feedback-view-tabs" role="tablist" aria-label="Feedback view">{(['assessment', 'corrections'] as const).map(view => <button key={view} type="button" role="tab" id={`feedback-tab-${view}`} aria-selected={feedbackView === view} aria-controls={`feedback-panel-${view}`} tabIndex={feedbackView === view ? 0 : -1} onClick={() => setFeedbackView(view)} onKeyDown={event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const next = event.key === 'Home' ? 'assessment' : event.key === 'End' ? 'corrections' : view === 'assessment' ? 'corrections' : 'assessment'; setFeedbackView(next); document.getElementById(`feedback-tab-${next}`)?.focus(); } }}>{view === 'assessment' ? 'Band feedback' : <>Corrections & next steps{correctionsBusy ? <span className="feedback-tab-spinner spinner" aria-hidden="true" /> : corrections ? <span className="feedback-tab-count" aria-hidden="true">{corrections.items.length}</span> : null}</>}</button>)}</div>
          <div id="feedback-panel-assessment" role="tabpanel" aria-labelledby="feedback-tab-assessment" hidden={feedbackView !== 'assessment'}>
          <div className="scoring-classification"><span>{CATEGORY_LABELS[result.question_category || ''] || 'Letter writing'}</span><span>Classification: {({ high: 'clear', medium: 'fairly certain', low: 'needs cross-checking' })[result.classification_confidence]}</span></div>
          {(!!result.quality_flags.length || result.status !== 'scored') && <div className="scoring-limitations"><Info size={17} aria-hidden="true" /><div><strong>Things to note</strong><ul>{(result.quality_flags.length ? result.quality_flags : [result.status === 'review_required' ? 'Inconsistent results. Please check the prompt and original essay, then grade again.' : 'More prompt context is needed before providing a full assessment.']).map((flag, i) => <li key={i}>{flag}</li>)}</ul>{result.status !== 'scored' && <button className="text-button" onClick={beginEditing}>{result.status === 'review_required' ? 'Check & grade again' : 'Add information'} <ArrowRight size={14} aria-hidden="true" /></button>}</div></div>}
          {result.criteria && <>
            <div className="scoring-criteria" role="tablist" aria-label="Four IELTS criteria" aria-orientation="vertical">
              {criterionKeys(result.task_type).map((key, index) => {
                const criterion = result.criteria![key]!;
                const isSelected = selected === key;
                return <button
                  key={key}
                  id={`criterion-${key}`}
                  role="tab"
                  aria-selected={isSelected}
                  aria-expanded={isSelected}
                  aria-controls="criterion-detail"
                  tabIndex={isSelected ? 0 : selected === null && index === 0 ? 0 : -1}
                  onClick={() => { setSelected(curr => curr === key ? null : key); setQuote(''); }}
                  onKeyDown={e => {
                    const keys = criterionKeys(result.task_type);
                    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                      e.preventDefault();
                      const target = e.key === 'Home' ? keys[0] : e.key === 'End' ? keys[keys.length - 1] : keys[(index + (e.key === 'ArrowDown' ? 1 : -1) + keys.length) % keys.length];
                      setSelected(target);
                      setQuote('');
                      document.getElementById(`criterion-${target}`)?.focus();
                    }
                  }}
                >
                  <span className="scoring-criterion-code">{CRITERIA[key].short}</span>
                  <span className="scoring-criterion-name">{CRITERIA[key].name}<small>{CRITERIA[key].description}</small></span>
                  <strong>{criterion.band === null ? '—' : criterion.band.toFixed(1)}</strong>
                  <ChevronDown size={16} aria-hidden="true" />
                </button>;
              })}
            </div>
            {selected && result.criteria[selected] ? (
              <CriterionDetail result={result} selected={selected} onQuote={q => { setQuote(q); setPassage(null); setEditing(false); }} selectedQuote={quote} />
            ) : (
              <div id="criterion-detail" role="region" aria-label="Detailed feedback" className="scoring-detail-collapsed">
                <p><Info size={15} aria-hidden="true" /> Click a criterion above (TR, CC, LR, GRA) to open detailed feedback and quoted evidence.</p>
              </div>
            )}
          </>}
          <details className="scoring-analysis"><summary>Prompt requirements & evaluation info <ChevronDown size={16} aria-hidden="true" /></summary><ul>{result.task_requirements.map((requirement, i) => <li key={i}>{requirement}</li>)}</ul><p>{result.classification_notes}</p>{!!result.potential_missing_context.length && <ul>{result.potential_missing_context.map((context, i) => <li key={i}>{context}</li>)}</ul>}<dl><dt>Rubric</dt><dd>{result.rubric_version}</dd><dt>Grading model</dt><dd>{result.examiner_model}</dd><dt>Analysis model</dt><dd>{result.analyzer_model}</dd><dt>Prompt</dt><dd>{result.prompt_version}</dd><dt>Grading session ID</dt><dd>{result.request_id}</dd></dl></details>
          </div>
          <div id="feedback-panel-corrections" role="tabpanel" aria-labelledby="feedback-tab-corrections" hidden={feedbackView !== 'corrections'}>{submitted && <CorrectionsPanel key={result.request_id} input={submitted} review={corrections} busy={correctionsBusy} error={correctionsError} notice={correctionsNotice} visible={feedbackView === 'corrections'} onStart={() => void runCorrections(submitted)} onStop={stopCorrections} onLocate={source => { setPassage(source); setQuote(''); setEditing(false); }} />}</div>
        </div> : <div className="scoring-empty"><img src="/capy-scholar.png" width="140" height="140" alt="Capy reads along with you" /><h2>Understand your writing, progress step by step.</h2><p>Add your prompt and essay. Capy will help you see your strengths and areas to improve.</p><div className="scoring-explainer"><div><BookOpenCheck size={19} aria-hidden="true" /><p><strong>All 4 criteria covered</strong><span>Task achievement, coherence, vocabulary, and grammar.</span></p></div><div><MessageSquareQuote size={19} aria-hidden="true" /><p><strong>Grounded in the original essay</strong><span>Every piece of feedback comes with a quote for your reference.</span></p></div><div><SproutIcon /><p><strong>Know your next step</strong><span>Understand what is holding your essay back from a higher band.</span></p></div></div><p className="scoring-gentle-note">A number to guide your way.<br />Every time you write, it's another step forward.</p></div>}
      </aside>
    </div>
  </div>;
}

function SproutIcon() { return <Check size={19} aria-hidden="true" />; }
function CriterionDetail({ result, selected, onQuote, selectedQuote }: { result: ScoringResult; selected: CriterionKey; onQuote: (quote: string) => void; selectedQuote: string }) {
  const criterion = result.criteria?.[selected];
  if (!criterion) return null;
  const pieces: ReactNode[] = criterion.evidence_quotes.map((q, i) => (
    <button
      key={i}
      type="button"
      className={selectedQuote === q ? 'selected' : ''}
      onClick={() => onQuote(q)}
      aria-label={`Quote verification: ${q}`}
    >
      <span className="scoring-quote-indicator" aria-hidden="true"><MessageSquareQuote size={16} /></span>
      <q lang="en">{q}</q>
      <span className="scoring-quote-action" aria-hidden="true"><ScanText size={14} /><span>Inspect essay</span></span>
    </button>
  ));
  return (
    <div id="criterion-detail" role="tabpanel" tabIndex={0} aria-labelledby={`criterion-${selected}`} className="scoring-detail">
      {pieces.length > 0 && (
        <div className="scoring-evidence-section">
          <div className="scoring-evidence-header">
            <span className="scoring-evidence-badge">
              <MessageSquareQuote size={16} aria-hidden="true" />
              <strong>Evidence in essay</strong>
              <span className="scoring-evidence-count">{criterion.evidence_quotes.length}</span>
            </span>
            <span className="scoring-evidence-hint">Click to inspect the original essay</span>
          </div>
          <div className="scoring-quotes">{pieces}</div>
        </div>
      )}
      <div className="scoring-reason-section">
        <h3>Why this evaluation?</h3>
        <p>{criterion.reason}</p>
      </div>
      <div className="scoring-next-band">
        <h3>{criterion.band === null ? 'For a complete assessment' : criterion.band === 9 ? 'Maintain writing quality' : 'To reach the next band'}</h3>
        <p>{criterion.next_band_gap}</p>
      </div>
    </div>
  );
}
