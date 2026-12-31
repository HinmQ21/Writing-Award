import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowDownToLine, ArrowRight, BookOpen, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, CloudRain, Crown, Download, FileText, Flame, Heart, House, Leaf, Library, LockKeyhole, Minus, NotebookPen, Plus, RotateCcw, Settings, ShieldCheck, Snowflake, Sparkles, Sprout, Star, Sun, Upload, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import './scoring/choices.css';
import './prompts.css';
import './writingSections.css';
import { BookOpenCheck, LogIn, Pencil } from 'lucide-react';
import { baseMood, capyBus, entrySteps, nextLogoPoke, reconcileSteps, REJECTED_STEPS, useCapyMood } from './capyMood';
import type { CapyMood, CapyStep } from './capyMood';
import { CapyMark, replayCapyLogo } from './CapyLogo';
import { activeWorld, attachPrompt, createProgress, dayKey, displayDate, DRAFT_KEY, editEssayText, editPrompt, essaySource, MAX_VERSION_NAME_LENGTH, minimumWords, nextVersion, parseProgress, PIECES, practiceTaskType, PROMPT_DRAFTS_KEY, promptTitle, reconcileProgress, renameEssay, STORAGE_KEY, submitEssay, TIMEZONE, wordCount, worldPieces, WORLDS } from './model';
import type { Essay, Page, Progress, PromptDetails, PromptSelection, ScoringEssay, Task, WritingPrompt } from './model';
import PromptChooser from './PromptChooser';
import { SavedPromptImage } from './PromptImageField';
import { EditPrompt, EditWriting } from './JournalEditors';
import { clearPromptImages, deletePromptImage, loadPromptImage } from './promptImages';
import { CATEGORY_LABELS, TASK_LABELS } from './scoring/TaskFields';
import { blankPractice, clearPracticeDrafts, draftScope, finishPracticeDraft, practiceDraftEpoch, readPracticeDraft, readScopedDraft, savePracticeDraft } from './practiceDrafts';
import type { DraftStore, PracticeDraft } from './practiceDrafts';
import { AccountRoot } from './accounts/AccountRoot';
import type { CloudWorkspace } from './accounts/workspace';
import { PromptImageOwner } from './promptImages';
import type { SceneHandle } from './Scene';
import { AppearanceSettings, ThemeToggle } from './theme';
import { readEssayFile, UPLOAD_ACCEPT } from './uploads';
const Scene = lazy(() => import('./Scene'));
const ScoringPage = lazy(() => import('./scoring/ScoringPage'));

const NAV: { page: Page; label: string; icon: LucideIcon }[] = [
  { page: 'home', label: 'Your space', icon: House }, { page: 'collection', label: 'Collection', icon: Library }, { page: 'journal', label: 'Writing journal', icon: BookOpen }, { page: 'scoring', label: 'IELTS feedback', icon: BookOpenCheck },
];
function currentPage(): Page { const h = location.hash.slice(1); return ['collection', 'journal', 'scoring', 'settings'].includes(h) ? h as Page : 'home'; }
function readInitial(workspace?: CloudWorkspace): { progress: Progress; issue: string; blocked: boolean; capySteps: CapyStep[] } {
  try {
    const raw = workspace ? JSON.stringify(workspace.progress) : localStorage.getItem(STORAGE_KEY);
    if (!raw) return { progress: createProgress(), issue: '', blocked: false, capySteps: [] };
    const saved = parseProgress(raw), progress = reconcileProgress(saved);
    return { progress, issue: '', blocked: false, capySteps: reconcileSteps(saved, progress) };
  } catch { return { progress: createProgress(false), issue: 'Could not read browser data. Previous data kept safe. You can download a backup in Settings before starting over.', blocked: true, capySteps: [] }; }
}
const TYPING_MS = 20_000;
const GRUMPY_NOTE = 'Capy puffs up its cheeks: "Okay, okay! One little pat at a time, please."';
function Dialog({ title, children, onClose, className = '' }: { title: string; children: ReactNode; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; const trigger = document.activeElement as HTMLElement | null; if (!d.open) d.showModal(); return () => { if (d.open) d.close(); trigger?.focus(); }; }, []);
  return <dialog ref={ref} className={`dialog ${className}`} onCancel={onClose} onKeyDown={e => {
    if (e.key !== 'Tab') return;
    const focusable = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]')].filter(el => el.getClientRects().length);
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (!first) { e.preventDefault(); return; }
    if (e.shiftKey && (document.activeElement === first || document.activeElement === e.currentTarget)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }} onClick={e => { if (e.target === e.currentTarget) { const b = e.currentTarget.getBoundingClientRect(); if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) onClose(); } }} aria-labelledby="dialog-title">
    <button className="icon-button dialog-close" aria-label="Close window" onClick={onClose}><X aria-hidden="true" size={20} /></button>
    <h2 id="dialog-title">{title}</h2>{children}
  </dialog>;
}
/** The brand link. Its mark is Capy's face: the streak mood, one more burst on hover or keyboard focus, a start when clicked. */
function Logo({ compact = false, mood, onReady, onPoke }: { compact?: boolean; mood: CapyMood; onReady: () => void; onPoke: () => void }) {
  return <a className="brand" href="#home" aria-label="Writing Award, back to your corner" onClick={onPoke} onPointerEnter={event => { if (event.pointerType === 'mouse') replayCapyLogo(); }} onFocus={event => { if (focusVisible(event.currentTarget)) replayCapyLogo(); }}><CapyMark mood={mood} onReady={onReady} />{!compact && <span>Writing<span>Award<span className="brand-dot">.</span></span></span>}</a>;
}
function focusVisible(element: Element) { try { return element.matches(':focus-visible'); } catch { return true; } }
function LoadingScene() { return <div className="scene-loading"><img src="/favicon.svg" width="64" height="64" alt="" /><span>Capy is opening up...</span></div>; }
function playReward() {
  try { const context = new AudioContext(); [523.25, 659.25, 783.99].forEach((f, i) => { const oscillator = context.createOscillator(), gain = context.createGain(); oscillator.type = 'sine'; oscillator.frequency.value = f; gain.gain.setValueAtTime(0, context.currentTime + i * .11); gain.gain.linearRampToValueAtTime(.075, context.currentTime + i * .11 + .03); gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + i * .11 + .5); oscillator.connect(gain); gain.connect(context.destination); oscillator.start(context.currentTime + i * .11); oscillator.stop(context.currentTime + i * .11 + .5); }); setTimeout(() => void context.close(), 1200); } catch { /* Audio is optional; the visual reward is always available. */ }
}

const CAPY_NOTES = [
  { src: '/capy-crown.png', alt: 'Capy wearing a crown and smiling', line1: 'A little bit every day.', line2: 'Capy is always here.' },
  { src: '/capy-writer.png', alt: 'Capy reading intently', line1: 'Line by little line.', line2: 'Growing big dreams.' },
  { src: '/capy-cheer.png', alt: 'Capy wearing a beret cheering', line1: 'Today is wonderful!', line2: 'Capy is proud of you.' },
  { src: '/capy-scholar.png', alt: 'Capy scholar reading a book', line1: 'Slow and steady.', line2: 'You are doing great.' },
] as const;

function App() {
  return <AccountRoot render={(workspace, account, instance) =>
    <WritingApp key={instance} workspace={workspace} account={account} />} />;
}

function WritingApp({ workspace, account }: { workspace?: CloudWorkspace; account?: ReactNode }) {
  const draftStore = workspace?.draftStore;
  const [initial] = useState(() => readInitial(workspace));
  const [progress, setProgress] = useState(initial.progress);
  const [issue, setIssue] = useState(initial.issue);
  const [blocked, setBlocked] = useState(initial.blocked);
  const [page, setPage] = useState<Page>(currentPage);
  const [help, setHelp] = useState(false);
  const [viewEssayId, setViewEssayId] = useState<string | null>(null);
  const viewEssay = progress.essays.find(essay => essay.id === viewEssayId);
  const [editingWriting, setEditingWriting] = useState(false);
  const [editingPrompt, setEditingPrompt] = useState<WritingPrompt | null>(null);
  const [scoringEssay, setScoringEssay] = useState<ScoringEssay | null>(null);
  const [linkEssay, setLinkEssay] = useState<Essay | null>(null);
  const [scoreAfterReward, setScoreAfterReward] = useState(false);
  const [reward, setReward] = useState<{ world: number; piece: number; complete: boolean; rewarded: boolean } | null>(null);
  const [animate, setAnimate] = useState(false);
  const [selectedWorld, setSelectedWorld] = useState(activeWorld(progress.pieces));
  const [resetConfirm, setResetConfirm] = useState(false);
  const [toast, setToast] = useState('');
  const [noteOffset, setNoteOffset] = useState(0);
  const sceneRef = useRef<SceneHandle>(null);
  const editWritingRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lastPage = useRef(page);
  // Capy's mood: queued reactions first, then Focused while the essay is being typed, then a resting mood from progress and the time of day.
  const [now, setNow] = useState(() => new Date());
  const [typing, setTyping] = useState(false);
  const typingTimer = useRef(0);
  const entryReaction = useRef<CapyStep[]>([]);
  const { mood: capyMood, play: playCapy, interrupt: interruptCapy, markReady: capyReady } = useCapyMood(typing ? 'Focused' : baseMood(progress, now), initial.capySteps);
  const onTyping = useCallback(() => {
    setTyping(true); interruptCapy(); // writing again ends any reaction still playing
    clearTimeout(typingTimer.current); typingTimer.current = window.setTimeout(() => setTyping(false), TYPING_MS);
  }, [interruptCapy]);
  const onRejected = useCallback(() => playCapy(REJECTED_STEPS), [playCapy]);
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => { clearInterval(timer); clearTimeout(typingTimer.current); }; }, []);
  useEffect(() => { if (initial.capySteps.some(step => step.mood === 'Chilly')) setToast(`A streak freeze covered yesterday. Your ${initial.progress.streak}-day streak is safe.`); }, [initial]);
  const world = activeWorld(progress.pieces);
  const count = worldPieces(progress.pieces, world);
  const doneToday = progress.lastRewardDay === dayKey();
  const baseNoteIdx = page === 'collection' ? 2 : page === 'journal' ? 1 : page === 'settings' ? 3 : doneToday ? 2 : 0;
  const activeNote = CAPY_NOTES[(baseNoteIdx + noteOffset) % CAPY_NOTES.length];
  useEffect(() => {
    const change = () => { if (currentPage() !== 'scoring') setScoringEssay(null); setPage(currentPage()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', change); return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => { if (lastPage.current !== page) { headingRef.current?.focus(); lastPage.current = page; } }, [page]);
  useEffect(() => {
    if (workspace) return;
    if (!initial.blocked) try { localStorage.setItem(STORAGE_KEY, JSON.stringify(initial.progress)); } catch { setIssue('Browser storage not ready. Please allow data saving or download a backup before closing the page.'); }
    const sync = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue) try { setProgress(reconcileProgress(parseProgress(event.newValue))); } catch { setIssue('Could not read data from another tab. You can download a backup in Settings.'); }
    };
    window.addEventListener('storage', sync); return () => window.removeEventListener('storage', sync);
  }, [initial, workspace]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);
  async function persist(next: Progress, allowOverwrite = false) {
    if (blocked && !allowOverwrite) throw new Error('Please download a backup of your old data and start fresh in Settings before saving a new piece.');
    if (workspace) await workspace.saveProgress(next);
    else try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { throw new Error('Could not save because browser storage is blocked or full. Your draft is still right here. Please download your piece before trying again.'); }
    setProgress(next); setIssue('');
  }
  function notify(message: string) { setToast(message); }
  function latestProgress() {
    if (workspace) return reconcileProgress(workspace.progress);
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored && !blocked ? reconcileProgress(parseProgress(stored)) : progress;
  }
  async function saveEditedPrompt(original: WritingPrompt, details: PromptDetails & { question: string }) {
    await persist(editPrompt(latestProgress(), original, details));
    setEditingPrompt(null);
    notify('Prompt updated for its linked versions.');
  }
  async function saveEditedWriting(original: Essay, text: string) {
    await persist(editEssayText(latestProgress(), original, text));
    finishWritingEdit();
    notify('Writing changes saved.');
  }
  function finishWritingEdit() {
    setEditingWriting(false);
    requestAnimationFrame(() => editWritingRef.current?.focus());
  }
  function closeEssay() {
    setViewEssayId(null);
    setEditingWriting(false);
  }
  // The logo and the world Capy react on their own: a click on the logo shows on its face only, a tap in the world is
  // answered by the world Capy only. Each counts its own pokes; the fourth within three seconds makes that Capy grumpy.
  function pokeLogo() { const reaction = nextLogoPoke(); capyBus.react(reaction); if (reaction === 'Grumpy') notify(GRUMPY_NOTE); }
  async function onSubmit(draft: PracticeDraft, scoreNow: boolean): Promise<Essay> {
    // Re-read at commit so two already-open tabs share the same daily reward.
    const latest = latestProgress();
    const result = submitEssay(latest, draft.text, draft.task, new Date(), draft, draft.name);
    const newDay = result.progress.lastRewardDay !== latest.lastRewardDay;
    await persist(result.progress);
    // Capy celebrates when the reward dialog closes and the new piece drops in.
    entryReaction.current = entrySteps(newDay, newDay && result.progress.streak % 7 === 0, result.complete);
    clearTimeout(typingTimer.current); setTyping(false); setScoreAfterReward(scoreNow); if (scoreNow) setScoringEssay(essaySource(result.progress.essays[0], result.progress)); setReward(result); setAnimate(false); setSelectedWorld(result.world);
    if (progress.sound) playReward();
    return result.progress.essays[0];
  }
  async function renameVersion(id: string, name: string) {
    await persist(renameEssay(latestProgress(), id, name));
    notify('Version name saved.');
  }
  function scoreEssay(essay: Essay) { setScoringEssay(essaySource(essay, progress)); location.hash = 'scoring'; }
  function writeVersion(promptId: string) {
    try {
      const prompt = progress.prompts.find(prompt => prompt.id === promptId);
      if (!prompt) throw new Error('This prompt is no longer available. Reopen your journal.');
      savePracticeDraft(readScopedDraft(blankPractice(prompt.task, prompt.id, prompt.question), draftStore), draftStore);
      setViewEssayId(null); location.hash = 'home';
    } catch (error) { setIssue((error as Error).message); }
  }
  async function linkPrompt(selection: PromptSelection) {
    if (!linkEssay) return;
    const latest = latestProgress();
    const updated = attachPrompt(latest, linkEssay.id, selection);
    await persist(updated); setLinkEssay(null); setViewEssayId(null); notify('Prompt linked. Your original writing and rewards are unchanged.');
  }
  function finishReward() { if (scoreAfterReward) { setScoreAfterReward(false); location.hash = 'scoring'; } else if (reward?.complete) { setSelectedWorld(reward.world); location.hash = 'collection'; } setReward(null); setAnimate(true); playCapy(entryReaction.current); entryReaction.current = []; }
  async function advanceDemo() {
    if (!progress.demo) return;
    try { const pieces = Math.min(63, (Math.floor(progress.pieces / 21) + 1) * 21); await persist({ ...progress, pieces }); setSelectedWorld(activeWorld(pieces)); setAnimate(false); notify(pieces === 63 ? 'Unlocked all 3 worlds in the sample data.' : `Unlocked ${WORLDS[activeWorld(pieces)].short} in the sample data.`); } catch (error) { setIssue((error as Error).message); }
  }
  async function exportData() {
    try {
      if (blocked) {
        download(localStorage.getItem(STORAGE_KEY) || JSON.stringify(progress), `writing-award-${dayKey()}.json`, 'application/json');
        return;
      }
      const latest = latestProgress();
      const writingDrafts = workspace?.readDrafts() ?? { latest: localStorage.getItem(DRAFT_KEY), byPrompt: localStorage.getItem(PROMPT_DRAFTS_KEY) };
      const ids = new Set(latest.prompts.map(prompt => prompt.imageId).filter((id): id is string => !!id));
      for (const draft of writingDrafts.recovered ?? []) if (draft.imageId) ids.add(draft.imageId);
      for (const raw of [writingDrafts.latest, writingDrafts.byPrompt]) {
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          for (const draft of Object.values<{ imageId?: string }>(parsed?.drafts ?? { latest: parsed })) {
            if (typeof draft?.imageId === 'string') ids.add(draft.imageId);
          }
        } catch { /* Keep unreadable draft data in the backup as stored. */ }
      }
      const images = await Promise.all([...ids].map(async id => [id, await loadPromptImage(id, workspace?.id).catch(() => undefined)] as const));
      const promptImages = Object.fromEntries(images.filter(([, image]) => !!image));
      download(JSON.stringify({ ...latest, writingDrafts, promptImages }, null, 2), `writing-award-${dayKey()}.json`, 'application/json');
      notify(images.some(([, image]) => !image) ? 'Backup downloaded. Some saved images were unavailable.' : 'Downloaded your data backup.');
    } catch {
      setIssue('Could not download your backup. Please check browser storage and try again.');
    }
  }
  async function startFresh() {
    try { await persist(createProgress(false), true); setBlocked(false); clearPracticeDrafts(); void clearPromptImages().catch(() => setIssue('Could not clear stored prompt images.')); setResetConfirm(false); location.hash = 'home'; notify('A fresh start. Capy is waiting for your first piece.'); } catch (error) { setIssue((error as Error).message); setResetConfirm(false); }
  }
  return <PromptImageOwner.Provider value={workspace?.id}><div className="app-shell">
    <a href="#main" className="skip-link" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to main content</a>
    <aside className="sidebar">
      <Logo mood={capyMood} onReady={capyReady} onPoke={pokeLogo} />
      <nav aria-label="Main navigation" className="side-nav">{NAV.map(({ page: p, label, icon: Icon }) => <a key={p} href={`#${p}`} aria-label={label} aria-current={page === p ? 'page' : undefined}><Icon aria-hidden="true" size={21} /><span>{label}</span>{page === p && <span className="nav-indicator" />}</a>)}</nav>
      <div className="sidebar-bottom">
        <button type="button" className="capy-note" onClick={() => setNoteOffset(n => (n + 1) % CAPY_NOTES.length)} aria-label="Change Capy's expression">
          <div className="note-art"><img src={activeNote.src} width="64" height="64" alt={activeNote.alt} /><Heart aria-hidden="true" size={15} /></div>
          <p>{activeNote.line1}<br /><strong>{activeNote.line2}</strong></p>
          <span className="note-dots" aria-hidden="true">{CAPY_NOTES.map((_, i) => <i key={i} className={i === (baseNoteIdx + noteOffset) % CAPY_NOTES.length ? 'active' : ''} />)}</span>
        </button>
        <button className="nav-button" onClick={() => setHelp(true)}><CircleHelp aria-hidden="true" size={20} /> How to play</button>
        <a className={`nav-button ${page === 'settings' ? 'selected' : ''}`} href="#settings" aria-current={page === 'settings' ? 'page' : undefined}><Settings aria-hidden="true" size={20} /> Settings</a>
        <div className="sidebar-footer"><Leaf aria-hidden="true" size={13} /> Made for your little progress</div>
      </div>
    </aside>
    <div className="main-shell">
      <header className="topbar">
        <div className="mobile-brand"><Logo compact mood={capyMood} onReady={capyReady} onPoke={pokeLogo} /></div>
        <span className="topbar-location"><Sprout aria-hidden="true" size={17} /> Where little things grow big</span>
        <div className="topbar-actions">
          <ThemeToggle />
          <span className="demo-badge"><span />{workspace ? 'Account workspace' : progress.demo ? 'Demo data' : 'Stored locally'}</span>
          {account && !workspace && page !== 'settings' && (
            <button type="button" className="button primary account-entry" onClick={() => { location.hash = 'settings'; }}>
              <LogIn aria-hidden="true" size={17} /> Sign in
            </button>
          )}
          <button className="icon-button help-top" aria-label="How-to guide" onClick={() => setHelp(true)}><CircleHelp aria-hidden="true" size={20} /></button>
          <a href="#settings" className="avatar" aria-label="Open settings"><img src="/capy-avatar.png" width="38" height="38" alt="Capy" /></a>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {issue && <div className="notice error-notice" role="alert"><ShieldCheck aria-hidden="true" size={20} /><p>{issue}</p><a href="#settings">Settings <ArrowRight aria-hidden="true" size={15} /></a></div>}
        <div className="page-heading"><div><h1 tabIndex={-1} ref={headingRef}>{page === 'home' ? <>One essay, <span>one little piece of happiness.</span></> : page === 'collection' ? 'Your worlds.' : page === 'journal' ? 'Every written page, a step further.' : page === 'scoring' ? 'Understand your writing, take another step forward.' : 'Tailor your cozy corner to fit you.'}</h1><p>{page === 'home' ? 'Hello there! Let\'s build something sweet with Capy today.' : page === 'collection' ? 'Small efforts stay behind as truly beautiful things.' : page === 'journal' ? 'Every piece is kept safe. Every effort is worth remembering.' : page === 'scoring' ? 'Join Capy in reviewing your writing, finding what shines and what can shine even brighter.' : 'A few gentle tweaks for a cozy writing flow.'}</p></div><Sun aria-hidden="true" className="heading-sun" size={40} strokeWidth={1.3} /></div>
        {page === 'home' && <>
          <div className="home-entry"><button className="button secondary quick-write" onClick={() => { document.querySelector('.writing-panel')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' }); document.getElementById('essay')?.focus({ preventScroll: true }); }}><NotebookPen aria-hidden="true" size={17} /> Write today <ArrowRight aria-hidden="true" size={16} /></button>{progress.demo && <p className="demo-intro"><span>Exploring with {progress.essays.filter(e => e.sample).length} sample pieces.</span> <a href="#settings">Begin your own journey <ArrowRight aria-hidden="true" size={13} /></a></p>}</div>
          <div className="dashboard-grid">
            <div className="world-column">
              <section className="world-panel" aria-labelledby="world-title">
                <div className="world-panel-heading"><div><h2 id="world-title">{WORLDS[world].short} <House aria-hidden="true" size={19} /></h2><p>{WORLDS[world].name}</p></div><span className="world-badge">World {world + 1}<span>/ 3</span></span></div>
                <div className={`scene-stage ${progress.rainyUntil && progress.rainyUntil >= dayKey() ? 'rainy' : ''}`}>
                  <div className="scene-status">{progress.rainyUntil && progress.rainyUntil >= dayKey() ? <><CloudRain aria-hidden="true" size={14} /> A bit of rain, then the sun will return</> : <><span className="status-dot" /> Growing right along with you</>}</div>
                  <div className="scene-stars" role="img" aria-label={`Decorative stars: ${progress.stars} out of 3`}>{[0, 1, 2].map(i => <Star aria-hidden="true" key={i} size={13} className={i < progress.stars ? "filled" : ""} style={{ opacity: i < progress.stars ? 1 : .35 }} />)}</div><Suspense fallback={<LoadingScene />}><Scene ref={sceneRef} world={world} pieces={count} animatePiece={animate} rainy={!!progress.rainyUntil && progress.rainyUntil >= dayKey()} onCapyPet={reaction => {
                    if (reaction === 'Grumpy') { notify(GRUMPY_NOTE); return; }
                    const quotes = [
                      'Capy: "A little bit every day, you\'re doing wonderfully!"',
                      'Capy: "Take a tiny moment of quiet just for yourself."',
                      'Capy: "Let\'s build another warm little piece together today!"',
                      'Capy is nodding along, reading attentively with you.',
                      'Capy: "Every little written page today, a beautiful world tomorrow."'
                    ];
                    notify(quotes[Math.floor(Math.random() * quotes.length)]);
                    if (progress.sound) playReward();
                  }} /></Suspense>
                  <div className="scene-controls" aria-label="Model controls"><button className="icon-button" aria-label="Rotate model left" onClick={() => sceneRef.current?.rotate(-1)}><ChevronLeft aria-hidden="true" size={17} /></button><button className="icon-button" aria-label="Rotate model right" onClick={() => sceneRef.current?.rotate(1)}><ChevronRight aria-hidden="true" size={17} /></button><span /><button className="icon-button" aria-label="Zoom out model" onClick={() => sceneRef.current?.zoom(-1)}><Minus aria-hidden="true" size={16} /></button><button className="icon-button" aria-label="Zoom in model" onClick={() => sceneRef.current?.zoom(1)}><Plus aria-hidden="true" size={16} /></button><button className="icon-button" aria-label="Reset view" onClick={() => sceneRef.current?.reset()}><RotateCcw aria-hidden="true" size={15} /></button></div>
                  <span className="scene-hint"><Sparkles aria-hidden="true" size={14} /> Tap Capy to interact · Drag to rotate 3D</span>
                </div>
                <div className="world-progress"><div className="progress-heading"><span><Sparkles aria-hidden="true" size={16} /> Piece by piece, a cozy home</span><strong>{count}<span> / 21 pieces</span></strong></div><div className="piece-track" role="progressbar" aria-label="World building progress" aria-valuenow={count} aria-valuemin={0} aria-valuemax={21}>{Array.from({ length: 21 }, (_, i) => <span key={i} className={i < count ? 'earned' : ''} />)}</div><div className="progress-footer"><span>{count === 21 ? 'World completed. So proud of you!' : `Only ${21 - count} writing days left to complete this world.`}</span><a href="#collection">Collection <ArrowRight aria-hidden="true" size={14} /></a></div></div>
              </section>
              <div className="stats-grid">
                <Stat icon={Flame} tone="peach" label="Current streak" value={progress.streak} unit={progress.streak === 1 ? 'day' : 'days'} description="A writing rhythm every day" />
                <Stat icon={Snowflake} tone="blue" label="Streak freeze" value={progress.freezes} unit={progress.freezes === 1 ? 'use' : 'uses'} description={progress.freezes ? 'A day off is totally fine' : 'Earn 1 freeze every 7 writing days'} />
                <Stat icon={NotebookPen} tone="mint" label="Written entries" value={progress.essays.length} unit={progress.essays.length === 1 ? 'essay' : 'essays'} description="Every entry is precious" />
              </div>
            </div>
            <WritingForm draftStore={draftStore} progress={progress} complete={progress.pieces === 63} key={progress.demo ? 'demo' : 'real'} doneToday={doneToday} onSubmit={onSubmit} onHelp={() => setHelp(true)} onDraftError={setIssue} onTyping={onTyping} onRejected={onRejected} />
          </div>
          <div className="daily-note"><span><Leaf aria-hidden="true" size={18} /><span>No need to be perfect. <strong>Just be here and write a little more.</strong></span></span>{progress.demo && <button className="text-button" onClick={advanceDemo} disabled={progress.pieces >= 63}><LockKeyhole aria-hidden="true" size={14} /> {progress.pieces >= 63 ? 'All sample worlds unlocked' : 'View next world'}<ArrowRight aria-hidden="true" size={14} /></button>}</div>
        </>}
        {page === 'collection' && <Collection progress={progress} selected={selectedWorld} onSelect={setSelectedWorld} onAdvance={advanceDemo} />}
        {page === 'journal' && <Journal progress={progress} onView={essay => setViewEssayId(essay.id)} onScore={scoreEssay} onWrite={writeVersion} onLink={setLinkEssay} onEditPrompt={setEditingPrompt} />}
        {page === 'scoring' && <Suspense fallback={<p role="status">Opening grading corner…</p>}><ScoringPage key={scoringEssay?.id || 'draft'} prefill={scoringEssay} draftStore={draftStore} accountId={workspace?.id} essays={progress.essays} prompts={progress.prompts} /></Suspense>}
        {page === 'settings' && <section className="settings-content" aria-label="App settings">{account}<AppearanceSettings /><div className="settings-group"><h2>Your writing rhythm</h2><div className="setting-row"><span><strong>Reward sounds</strong><small>A gentle sound when you finish writing.</small></span><button className={`switch ${progress.sound ? 'on' : ''}`} role="switch" aria-checked={progress.sound} aria-label="Reward sounds" onClick={async () => { try { await persist({ ...latestProgress(), sound: !progress.sound }); if (!progress.sound) playReward(); } catch (error) { setIssue((error as Error).message); } }}><span /></button></div><div className="setting-row"><span><strong>Your timezone</strong><small>A new day begins at 00:00 Vietnam time.</small></span><span className="timezone">UTC+7 · Vietnam</span></div><div className="setting-row"><span><strong>Gentle motion</strong><small>Follows your device's reduced motion settings.</small></span><Leaf aria-hidden="true" size={22} className="muted-icon" /></div></div><div className="settings-group"><h2>Your data</h2><p className="settings-intro">{workspace ? 'Your account stores saved writing and progress. Download a backup to keep a copy.' : 'Entries and progress are saved in this browser. Download a backup before clearing browser data.'}</p><div className="setting-row"><span><strong>Download data backup</strong><small>All prompts, versions, drafts and progress in JSON format.</small></span><button className="button secondary" onClick={exportData}><Download aria-hidden="true" size={16} /> Download backup</button></div>{!workspace && <div className="setting-row"><span><strong>{progress.demo ? 'Start your own journey' : 'Start over from scratch'}</strong><small>{progress.demo ? 'Clear samples, entries, and drafts to start from the very first piece.' : 'Clear all entries, drafts, and progress on this device.'}</small></span><button className="button secondary" onClick={() => setResetConfirm(true)}><RotateCcw aria-hidden="true" size={16} /> Start fresh</button></div>}</div><div className="demo-explanation"><Sprout aria-hidden="true" size={24} /><div><h3>A demo, a peaceful corner.</h3><p>{workspace ? 'Writing Award syncs your saved work to your account.' : 'Guest writing is saved in this browser.'} You can get AI feedback in the IELTS feedback section. {progress.demo ? 'You are exploring with 12 sample entries.' : 'You are writing with your own data.'} Earn one piece per valid day; extra entries are still saved to your journal.</p><button className="text-button" onClick={() => setHelp(true)}>Learn how it works <ArrowRight aria-hidden="true" size={15} /></button></div></div></section>}
        <footer className="page-footer"><span>Writing Award <span>·</span> One essay. One little piece of happiness.</span><span><ShieldCheck aria-hidden="true" size={13} />{page === 'scoring' ? 'Grading via Gemini · Estimated Band' : 'Saved only on your browser'}</span></footer>
      </main>
    </div>
    <nav className="mobile-nav" aria-label="Mobile navigation">{[...NAV, { page: 'settings' as Page, label: 'Settings', icon: Settings }].map(({ page: p, label, icon: Icon }) => <a key={p} href={`#${p}`} aria-label={label} aria-current={page === p ? 'page' : undefined}><Icon aria-hidden="true" size={22} /><span>{label}</span></a>)}</nav>
    <div className="toast" role="status" aria-live="polite">{toast && <span><CheckCheck aria-hidden="true" size={18} />{toast}</span>}</div>
    {help && <Dialog title="Every entry, every piece of happiness." onClose={() => setHelp(false)}><p className="dialog-intro">Just a little time each day. Capy will help you build a world.</p><ol className="help-steps"><li><NotebookPen aria-hidden="true" /><div><h3>Write an IELTS essay</h3><p>Task 1 from 150 words, Task 2 from 250 words. Paste your text or upload a Word .docx, .txt, or .md file.</p></div></li><li><Sparkles aria-hidden="true" /><div><h3>Get one piece every day</h3><p>The first valid entry of the day earns a piece and grows your streak. Extra entries are saved without adding a piece.</p></div></li><li><House aria-hidden="true" /><div><h3>Build a whole world</h3><p>Complete the Capy Cottage in 21 writing days, then work towards the Magic Tree and Lego Capybara. Built structures are always kept.</p></div></li><li><Snowflake aria-hidden="true" /><div><h3>A day off is totally fine</h3><p>Earn 1 freeze every 7 consecutive days (max 2). Miss a day to auto-use 1 freeze to keep your streak, no piece earned. Miss more than a day or run out of freezes: your streak resets to 0, you lose 1 decorative star, and a little rain appears temporarily. Pieces and entries remain safe.</p></div></li></ol><p className="help-footnote">Days are calculated by {TIMEZONE} (UTC+7). Progress is saved locally. The IELTS feedback section provides AI band estimates; rewards are based on your daily writing practice.</p><button className="button primary full-width" onClick={() => setHelp(false)}>Got it <Heart aria-hidden="true" size={17} /></button></Dialog>}
    {reward && <Dialog title={reward.rewarded ? reward.complete ? 'A world has taken shape!' : 'You did wonderfully today!' : 'One more entry, one more step forward.'} onClose={finishReward} className="reward-dialog">{reward.rewarded && <div className="confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>}<div className="reward-art"><span className="reward-star s1"><Sparkles aria-hidden="true" size={24} /></span>{reward.complete ? <Crown aria-hidden="true" size={70} strokeWidth={1.3} /> : reward.rewarded ? <Suspense fallback={<House aria-hidden="true" size={70} strokeWidth={1.3} />}><Scene world={reward.world} pieces={reward.piece} miniature rewardPiece /></Suspense> : <BookOpen aria-hidden="true" size={70} strokeWidth={1.3} />}<span className="reward-star s2"><Star aria-hidden="true" size={20} /></span></div><p>{reward.rewarded ? reward.complete ? '21 days of small efforts. A truly proud creation.' : 'An entry has been saved. Something sweet just grew.' : progress.pieces === 63 ? 'All three worlds are complete. New entries are still saved, and your writing streak continues!' : 'Entry saved to your journal. You\'ve already got today\'s piece; let\'s build more tomorrow.'}</p>{reward.rewarded && <div className="reward-piece"><Sparkles aria-hidden="true" size={18} /><strong>{reward.complete ? `${WORLDS[reward.world].short} · 21/21 pieces` : reward.world === 0 ? PIECES[reward.piece - 1] : `Piece ${reward.piece} · ${WORLDS[reward.world].short}`}</strong></div>}{reward.complete && reward.world < 2 && <p className="unlock-note"><LockKeyhole aria-hidden="true" size={16} />{WORLDS[reward.world + 1].short} unlocked! A valid submission tomorrow will build the first piece.</p>}<button className="button primary full-width" onClick={finishReward}>{scoreAfterReward ? 'Continue grading' : 'Back to the build'} <ArrowRight aria-hidden="true" size={17} /></button></Dialog>}
    {viewEssay && <Dialog title={viewEssay.title} onClose={closeEssay} className="essay-dialog">
      {editingWriting ? <EditWriting key={viewEssay.id} essay={viewEssay} onSave={saveEditedWriting} onCancel={finishWritingEdit} /> : <>
      <div className="essay-edit-actions">
        <RenameVersion key={viewEssay.id} title={viewEssay.title} onSave={name => renameVersion(viewEssay.id, name)} />
        <button ref={editWritingRef} type="button" className="text-button" onClick={() => setEditingWriting(true)}><Pencil size={15} aria-hidden="true" /> Edit writing</button>
      </div>
      <div className="essay-meta">
        <span>Task {viewEssay.task}</span><span>{viewEssay.words} words</span><span>{displayDate(viewEssay.date)}</span>
        {viewEssay.sample && <span>Sample data</span>}
      </div>
      {viewEssay.promptId ? <div className="essay-prompt-context">
        <strong>Prompt · Version {viewEssay.versionNumber}</strong>
        <p>{progress.prompts.find(prompt => prompt.id === viewEssay.promptId)?.question}</p>
        <SavedPromptImage id={progress.prompts.find(prompt => prompt.id === viewEssay.promptId)?.imageId} />
        <button type="button" className="text-button" onClick={() => writeVersion(viewEssay.promptId!)}>Write another version <ArrowRight size={15} aria-hidden="true" /></button>
      </div> : <p className="legacy-prompt-note">No prompt was saved with this older entry. <button type="button" className="text-button" onClick={() => { setLinkEssay(viewEssay); setViewEssayId(null); }}>Add a prompt</button></p>}
      <article className="essay-text" lang="en">{viewEssay.text}</article>
      <button className="button primary" onClick={() => { scoreEssay(viewEssay); setViewEssayId(null); }}><BookOpenCheck aria-hidden="true" size={17} /> Grade this piece</button>{' '}
      <button className="button secondary" onClick={() => download(viewEssay.text, `writing-${viewEssay.id}.txt`, 'text/plain')}><ArrowDownToLine aria-hidden="true" size={16} /> Download essay</button>
      </>}
    </Dialog>}
    {editingPrompt && <Dialog title="Edit shared prompt" onClose={() => setEditingPrompt(null)} className="essay-dialog">
      <EditPrompt key={editingPrompt.id} prompt={editingPrompt} onSave={saveEditedPrompt} onCancel={() => setEditingPrompt(null)} />
    </Dialog>}
    {linkEssay && <Dialog title="Add a prompt to this entry" onClose={() => setLinkEssay(null)}><LinkPromptForm essay={linkEssay} progress={progress} owner={workspace?.id} onSave={linkPrompt} onCancel={() => setLinkEssay(null)} /></Dialog>}
    {resetConfirm && <Dialog title="Start a new journey?" onClose={() => setResetConfirm(false)}><p className="dialog-intro">Current writing, drafts, and progress on this device will be cleared. You can download a backup first to keep your hard work.</p><div className="dialog-actions"><button className="button secondary" onClick={exportData}><Download aria-hidden="true" size={16} /> Download backup</button><button className="button secondary" onClick={() => setResetConfirm(false)}>Keep this journey</button><button className="button danger" onClick={startFresh}>Clear and start fresh</button></div></Dialog>}
  </div></PromptImageOwner.Provider>;
}

function Stat({ icon: Icon, tone, label, value, unit, description }: { icon: LucideIcon; tone: string; label: string; value: number; unit: string; description: string }) {
  return <div className={`stat stat-${tone}`}><div className="stat-top"><span className="stat-icon"><Icon aria-hidden="true" size={21} /></span><span>{label}</span></div><div className="stat-value">{value}<span>{unit}</span></div><p>{description}</p></div>;
}
function WritingForm({ draftStore, progress, complete, doneToday, onSubmit, onHelp, onDraftError, onTyping, onRejected }: { draftStore?: DraftStore; progress: Progress; complete: boolean; doneToday: boolean; onSubmit: (draft: PracticeDraft, scoreNow: boolean) => Promise<Essay>; onHelp: () => void; onDraftError: (message: string) => void; onTyping: () => void; onRejected: () => void }) {
  const [draft, setDraft] = useState(() => readPracticeDraft(draftStore));
  const text = draft.text, task = draft.task;
  function setText(text: string) { setDraft(old => ({ ...old, text })); }
  const [scoreNow, setScoreNow] = useState(false);
  const [mode, setMode] = useState<'paste' | 'upload'>('paste');
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileReading, setReading] = useState(false);
  const [imageReading, setImageReading] = useState(false);
  const reading = fileReading || imageReading;
  const [saving, setSaving] = useState(false);
  const [savedDraft, setSavedDraft] = useState(false);
  const [promptError, setPromptError] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadController = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const draftRef = useRef(draft); draftRef.current = draft;
  useEffect(() => { const epoch = practiceDraftEpoch(); return () => { if (practiceDraftEpoch() === epoch) try { savePracticeDraft(draftRef.current, draftStore); } catch { /* Keep the last successfully saved draft. */ } }; }, []);
  function switchDraft(target: PracticeDraft) {
    try { savePracticeDraft(draft, draftStore); const next = readScopedDraft(target, draftStore); setDraft(next); setSavedDraft(!!next.text); setFileName(''); setError(''); setPromptError(false); }
    catch { onDraftError('Could not switch drafts safely. Download your current writing before trying again.'); }
  }
  function choosePrompt(selection: PromptSelection) {
    const target = { ...blankPractice(task), ...selection };
    if (draftScope(target) !== draftScope(draft)) switchDraft(target);
    else { setDraft(old => ({ ...old, ...selection })); setPromptError(false); setError(''); }
  }
  const words = wordCount(text), minimum = minimumWords(task), ready = words >= minimum;
  useEffect(() => {
    const t = setTimeout(() => {
      try { savePracticeDraft(draft, draftStore); setSavedDraft(!!draft.text); } catch { setSavedDraft(false); onDraftError('Couldn\'t auto-save draft. You can download your writing to keep it safe.'); }
    }, 450); return () => clearTimeout(t);
  }, [draft, draftStore, onDraftError]);
  useEffect(() => () => { const controller = uploadController.current; uploadController.current = null; controller?.abort(); }, []);
  async function uploadFile(file: File | undefined) {
    if (!file || busyRef.current || imageReading) return;
    uploadController.current?.abort();
    const controller = new AbortController(); uploadController.current = controller;
    setReading(true); setError('');
    try {
      const value = await readEssayFile(file, controller.signal);
      if (controller.signal.aborted) return;
      setText(value); setFileName(file.name); setSavedDraft(false); setMode('paste');
      requestAnimationFrame(() => textRef.current?.focus({ preventScroll: true }));
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Couldn\'t read the file. Please try again or paste your writing directly.');
    } finally {
      if (uploadController.current === controller) { setReading(false); if (fileRef.current) fileRef.current.value = ''; }
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busyRef.current || reading) return;
    if (!ready) { setError(`Task ${task} needs at least ${minimum} words. You still need ${minimum - words} more words.`); setMode('paste'); onRejected(); requestAnimationFrame(() => textRef.current?.focus()); return; }
    if (!draft.promptId && (draft.source === 'saved' || !/[\p{L}\p{N}]/u.test(draft.question))) { setPromptError(true); setError('Choose or enter a writing prompt before saving this version.'); onRejected(); requestAnimationFrame(() => document.getElementById(draft.source === 'saved' ? 'practice-prompt-search' : 'practice-question')?.focus()); return; }
    busyRef.current = true; setSaving(true); setError('');
    try {
      await new Promise<void>(r => setTimeout(r, 180)); const saved = await onSubmit(draft, scoreNow);
      const clean = blankPractice(task, saved.promptId ?? null, draft.question);
      setDraft(clean); draftRef.current = clean; setFileName(''); setSavedDraft(false);
      try { finishPracticeDraft(draft, clean, draftStore); } catch { onDraftError('Your version is saved, but the local draft could not be cleared. Check your journal before saving again.'); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Couldn\'t save writing. Your draft is still here—let\'s try again.'); } finally { busyRef.current = false; setSaving(false); }
  }
  return <section className="writing-panel" aria-labelledby="writing-title"><div className="writing-heading"><span className="writing-icon"><NotebookPen aria-hidden="true" size={22} /></span><h2 id="writing-title">What would you like to write today?</h2><img className="writing-capy-mascot" src="/capy-writer.png" width="52" height="43" alt="" aria-hidden="true" /></div><p className="writing-description">Take a little time just for you.<br />Capy will be right here waiting.</p><form onSubmit={submit} noValidate>
    <section className="writing-form-prompt" aria-labelledby="practice-prompt-title">
      <div className="writing-form-heading">
        <h3 id="practice-prompt-title"><BookOpen aria-hidden="true" size={18} /> Prompt details</h3>
        <span className="writing-form-required">Required</span>
      </div>
      <fieldset className="task-selector" disabled={saving || reading || !!draft.promptId}><legend>Choose writing type</legend>{([1, 2] as Task[]).map(t => <label key={t} className={task === t ? 'checked' : ''}><input type="radio" name="task" value={t} checked={task === t} onChange={() => { if (draft.source === 'saved') switchDraft({ ...blankPractice(t), source: 'saved' }); else { setDraft(old => ({ ...old, task: t, taskType: practiceTaskType(t, old.taskType), category: undefined })); setError(''); } }} /><span>Task {t}<small>{minimumWords(t)}+ words</small></span>{task === t && <Check aria-hidden="true" size={14} />}</label>)}</fieldset>
      <PromptChooser prompts={progress.prompts} essays={progress.essays} task={task} value={draft} onChange={choosePrompt} onImageReading={setImageReading} disabled={saving || reading} invalid={promptError} showLegend={false} />
    </section>
    <section className="writing-form-response" aria-labelledby="practice-response-title">
      <div className="writing-form-heading"><h3 id="practice-response-title"><FileText aria-hidden="true" size={18} /> Your writing</h3></div>
      {draft.promptId && <p className="practice-version-label">Writing Version {nextVersion(progress, draft.promptId)} <span>· Earlier versions stay in your journal</span></p>}
      <div className="version-name-field practice-version-name">
        <label htmlFor="practice-version-name">Version name <span>(optional)</span></label>
        <input id="practice-version-name" type="text" value={draft.name} maxLength={MAX_VERSION_NAME_LENGTH}
          placeholder="e.g. Revised argument" disabled={saving || reading}
          onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </div>
      <div className="input-tabs" role="tablist" aria-label="Import writing"><button type="button" role="tab" id="paste-tab" aria-selected={mode === 'paste'} aria-controls="writing-input" onClick={() => setMode('paste')} onKeyDown={e => { if (e.key === 'ArrowRight') { setMode('upload'); document.getElementById('upload-tab')?.focus(); } }} tabIndex={mode === 'paste' ? 0 : -1}><FileText aria-hidden="true" size={15} /> Paste writing</button><button type="button" role="tab" id="upload-tab" aria-selected={mode === 'upload'} aria-controls="writing-upload" onClick={() => setMode('upload')} onKeyDown={e => { if (e.key === 'ArrowLeft') { setMode('paste'); document.getElementById('paste-tab')?.focus(); } }} tabIndex={mode === 'upload' ? 0 : -1}><Upload aria-hidden="true" size={15} /> Upload file</button></div>
      {mode === 'paste' && (reading ? <p className="import-notice" role="status">Reading file content… Hang on just a moment.</p> : fileName && <p className="import-notice" role="status"><FileText aria-hidden="true" size={15} /><span>Read <strong>{fileName}</strong>. You can edit the content before saving.</span></p>)}
      {mode === 'paste' ? <div id="writing-input" role="tabpanel" aria-labelledby="paste-tab" className={`editor ${error ? 'has-error' : ''}`}><label className="sr-only" htmlFor="essay">IELTS Writing Task {task}</label><textarea id="essay" ref={textRef} value={text} maxLength={100_000} readOnly={reading} onChange={e => { setText(e.target.value); setError(''); setSavedDraft(false); onTyping(); }} placeholder={`Paste your Writing Task ${task} here…\n\nEvery little word is a big step forward.`} aria-describedby={`word-count ${error ? 'form-error' : 'writing-note'}`} aria-invalid={!!error} spellCheck={false} lang="en" /><div className="editor-footer"><span className="draft-status">{savedDraft ? <><Check aria-hidden="true" size={12} /> Draft saved</> : fileName ? <><FileText aria-hidden="true" size={12} /> File read</> : 'Your cozy corner'}</span><span id="word-count" className={`word-count ${ready ? 'ready' : ''}`}>{ready && <Check aria-hidden="true" size={12} />}<strong>{words}</strong> / {minimum} words</span></div></div> : <div id="writing-upload" role="tabpanel" aria-labelledby="upload-tab" className="upload-panel" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void uploadFile(e.dataTransfer.files[0]); }}><Upload aria-hidden="true" size={30} strokeWidth={1.4} /><strong>{reading ? 'Reading writing…' : 'Bring your writing here'}</strong><p>Drag and drop files or choose from device</p><button type="button" className="button secondary" disabled={reading} onClick={() => fileRef.current?.click()}>Choose writing file</button><small>Word (.docx), TXT, Markdown · up to 5 MB</small></div>}
      <input className="sr-only" tabIndex={-1} type="file" accept={UPLOAD_ACCEPT} disabled={reading || saving} ref={fileRef} aria-label="Choose Word DOCX, TXT, or Markdown file" onChange={e => void uploadFile(e.target.files?.[0])} />
      {error && <p className="form-error" id="form-error" role="alert">{error}{text && <button className="text-button" type="button" onClick={() => download(text, 'writing-draft.txt', 'text/plain')}><Download aria-hidden="true" size={13} /> Download draft</button>}</p>}
      <p className="writing-note" id="writing-note">{complete ? <><CheckCheck aria-hidden="true" size={14} /> Three worlds completed. Let's keep writing.</> : doneToday ? <><CheckCheck aria-hidden="true" size={14} /> Today's piece received. New writing will still be saved.</> : <><Sprout aria-hidden="true" size={15} /> Reach {minimum} words, and a new piece is yours.</>}</p>
    </section>
    <div className="home-score-choice"><label><input type="checkbox" checked={scoreNow} onChange={event => setScoreNow(event.target.checked)} disabled={saving || reading} /><span>Get IELTS feedback for this piece</span></label><p>{scoreNow ? 'After saving, your prompt and this version carry into scoring. Check the prompt details before grading. Sent to Gemini only when you click Score IELTS essay.' : 'You can just save and claim today\'s piece, then score it from your journal anytime.'}</p></div>
    <button className="button primary submit-button" type="submit" disabled={saving || reading}>{saving ? <><span className="spinner" /> Saving writing…</> : <><NotebookPen aria-hidden="true" size={18} />{scoreNow ? 'Save & continue grading' : complete ? 'Save writing' : doneToday ? 'Save another writing' : 'Save & claim piece'}<ArrowRight aria-hidden="true" size={18} /></>}</button>
  </form><div className="writing-reassurance"><ShieldCheck aria-hidden="true" size={14} /> {draftStore ? 'Writing is saved to your account.' : 'Writing is saved only on your browser.'}</div><a className="text-button writing-help" href="#scoring"><BookOpenCheck aria-hidden="true" size={14} /> Get IELTS feedback for writing <ArrowRight aria-hidden="true" size={14} /></a><button className="text-button writing-help" onClick={onHelp}>How is a piece calculated? <CircleHelp aria-hidden="true" size={13} /></button></section>;
}
function Collection({ progress, selected, onSelect, onAdvance }: { progress: Progress; selected: number; onSelect: (world: number) => void; onAdvance: () => void }) {
  const available = activeWorld(progress.pieces);
  return <section className="collection-content" aria-label="World collection"><div className="collection-grid">{WORLDS.map((w, i) => {
    const count = worldPieces(progress.pieces, i), locked = i > available, complete = count === 21;
    return <button key={w.name} className={`collection-world ${w.color} ${locked ? 'locked' : ''} ${selected === i ? 'active' : ''}`} onClick={() => onSelect(i)} disabled={locked} aria-pressed={selected === i} aria-describedby={`world-desc-${i}`}><div className="collection-world-top"><span>World {i + 1}</span>{locked ? <LockKeyhole aria-hidden="true" size={18} /> : complete ? <CheckCheck aria-hidden="true" size={19} /> : <Sprout aria-hidden="true" size={18} />}</div><div className="collection-preview"><Suspense fallback={<LoadingScene />}><Scene world={i} pieces={locked ? 21 : Math.max(count, 1)} miniature /></Suspense>{locked && <span className="locked-overlay"><LockKeyhole aria-hidden="true" size={24} /></span>}</div><h2>{w.short}</h2><p>{w.subtitle}</p><span className="collection-world-state" id={`world-desc-${i}`}>{locked ? `Complete ${WORLDS[i - 1].short} to unlock` : complete ? 'Completed · 21/21 pieces' : `${count}/21 pieces · Under construction`}</span></button>;
  })}</div><div className="collection-detail"><div className="section-title-row"><h2>Your {WORLDS[selected].short}</h2><a href="#home" className="text-button">Back to writing practice <ArrowRight aria-hidden="true" size={16} /></a></div><p className="muted">The pieces you've earned will always stay here.</p><div className="piece-list">{Array.from({ length: 21 }, (_, i) => <div key={i} className={i < worldPieces(progress.pieces, selected) ? 'piece earned' : 'piece'}><span>{i < worldPieces(progress.pieces, selected) ? <Check aria-hidden="true" size={16} /> : <LockKeyhole aria-hidden="true" size={14} />}</span><span>{selected === 0 ? PIECES[i] : `Piece ${i + 1}`}</span><small>{i < worldPieces(progress.pieces, selected) ? 'Placed' : `Day ${i + 1}`}</small></div>)}</div></div>{progress.demo && <div className="notice demo-notice"><Sparkles aria-hidden="true" size={20} /><p>You're viewing sample progress. Explore the next world to try switching chapters.</p><button className="button secondary" onClick={onAdvance} disabled={progress.pieces >= 63}>{progress.pieces >= 63 ? 'All worlds unlocked' : 'View next world'}<ArrowRight aria-hidden="true" size={15} /></button></div>}</section>;
}
function RenameVersion({ title, onSave }: { title: string; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);

  function close() {
    setName(null);
    setError('');
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  if (name === null) return <button ref={triggerRef} type="button" className="text-button rename-version" onClick={() => setName(title)}>
    <Pencil size={15} aria-hidden="true" /> Rename version
  </button>;

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await onSave(name ?? '');
      close();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return <form className="rename-version-form" onSubmit={submit}>
    <div className="version-name-field">
      <label htmlFor="rename-version-name">Version name</label>
      <input id="rename-version-name" type="text" autoFocus value={name} maxLength={MAX_VERSION_NAME_LENGTH}
        onChange={event => { setName(event.target.value); setError(''); }}
        aria-describedby={error ? 'rename-version-error' : undefined} />
    </div>
    {error && <p id="rename-version-error" className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button type="button" className="button secondary" onClick={close}>Cancel</button>
      <button type="submit" className="button primary" disabled={!name.trim() || name.trim() === title}>Save name</button>
    </div>
  </form>;
}

function LinkPromptForm({ essay, progress, onSave, onCancel, owner }: { owner?: string; essay: Essay; progress: Progress; onSave: (selection: PromptSelection) => Promise<void>; onCancel: () => void }) {
  const [selection, setSelection] = useState<PromptSelection>({ promptId: null, question: '', source: 'new' });
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const stagedImage = useRef<string | undefined>(undefined);
  useEffect(() => () => {
    if (!owner && stagedImage.current) void deletePromptImage(stagedImage.current).catch(() => {});
  }, []);

  function change(value: PromptSelection) {
    if (!owner && stagedImage.current && stagedImage.current !== value.imageId) void deletePromptImage(stagedImage.current).catch(() => {});
    stagedImage.current = value.imageId;
    setSelection(value);
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (reading) return;
    try {
      await onSave(selection);
      stagedImage.current = undefined;
    } catch (err) { setError((err as Error).message); }
  }

  return <form className="link-prompt-form" onSubmit={submit} noValidate>
    <p className="dialog-intro">Link this Task {essay.task} entry to a new or saved prompt. It will receive the next available version number.</p>
    <PromptChooser prefix="link" prompts={progress.prompts} essays={progress.essays} task={essay.task} value={selection}
      onChange={change} onImageReading={setReading} disabled={reading} invalid={!!error} />
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="dialog-actions">
      <button type="button" className="button secondary" onClick={onCancel}>Keep entry as it is</button>
      <button type="submit" className="button primary" disabled={reading}>Save prompt link</button>
    </div>
  </form>;
}
function Journal({ progress, onView, onScore, onWrite, onLink, onEditPrompt }: { progress: Progress; onView: (essay: Essay) => void; onScore: (essay: Essay) => void; onWrite: (promptId: string) => void; onLink: (essay: Essay) => void; onEditPrompt: (prompt: WritingPrompt) => void }) {
  const [query, setQuery] = useState(''); const [task, setTask] = useState('all');
  const match = query.toLocaleLowerCase().trim();
  const matches = (essay: Essay, prompt?: WritingPrompt) => (task === 'all' || String(essay.task) === task) && `${prompt?.question ?? ''} ${essay.title} ${essay.text} Version ${essay.versionNumber ?? ''}`.toLocaleLowerCase().includes(match);
  const latestDate = (versions: Essay[]) => versions.reduce((latest, essay) => essay.date > latest ? essay.date : latest, '');
  const groups = progress.prompts.map(prompt => ({ prompt, versions: progress.essays.filter(essay => essay.promptId === prompt.id && matches(essay, prompt)).sort((a, b) => (b.versionNumber ?? 0) - (a.versionNumber ?? 0)) })).filter(group => group.versions.length).sort((a, b) => latestDate(b.versions).localeCompare(latestDate(a.versions)));
  const legacy = progress.essays.filter(essay => !essay.promptId && matches(essay));
  const count = groups.reduce((sum, group) => sum + group.versions.length, legacy.length);
  function entry(essay: Essay) {
    return <div key={essay.id} className="journal-entry-wrap"><button className="journal-entry" onClick={() => onView(essay)}><span className="entry-icon"><FileText aria-hidden="true" size={24} strokeWidth={1.5} /></span><span className="entry-main"><strong>{essay.versionNumber ? `Version ${essay.versionNumber} · ` : ''}{essay.title}</strong><span>Task {essay.task}<i />{essay.words} words<i />{displayDate(essay.date)}{essay.sample && <span className="sample-tag">Sample</span>}</span></span><span className="entry-reward">{essay.rewarded ? <><Sparkles aria-hidden="true" size={15} /> Pieces received</> : <><Check aria-hidden="true" size={15} /> Saved</>}</span><ChevronRight aria-hidden="true" size={18} /></button><div className="journal-entry-actions"><button className="button secondary journal-score-action" aria-label={`Review: ${essay.versionNumber ? `Version ${essay.versionNumber} · ` : ''}${essay.title}`} onClick={() => onScore(essay)}><BookOpenCheck size={16} aria-hidden="true" /> Score essay</button>{!essay.promptId && <button type="button" className="text-button" onClick={() => onLink(essay)}>Add a prompt</button>}</div></div>;
  }
  return <section className="journal-content" aria-label="Writing log"><div className="journal-tools"><label className="search-field"><BookOpen aria-hidden="true" size={18} /><span className="sr-only">Find piece</span><input type="search" placeholder="Search prompts or versions…" value={query} onChange={event => setQuery(event.target.value)} /></label><label className="filter-field"><span className="sr-only">Filter type</span><select value={task} onChange={event => setTask(event.target.value)}><option value="all">All types</option><option value="1">Task 1</option><option value="2">Task 2</option></select><ChevronDown aria-hidden="true" size={16} /></label></div><div className="journal-count" role="status">{count} saved {count === 1 ? 'version' : 'versions'} · {groups.length} {groups.length === 1 ? 'prompt' : 'prompts'}{legacy.length > 0 && ` · ${legacy.length} older entries without a prompt`}</div>{count ? <div className="journal-prompt-groups">{groups.map(({ prompt, versions }, index) => <details className="journal-prompt-group" key={prompt.id} open={index === 0 || !!match}><summary><BookOpen size={22} aria-hidden="true" /><span><strong>{promptTitle(prompt.question)}</strong><small>{TASK_LABELS[practiceTaskType(prompt.task, prompt.taskType)]}{prompt.category && prompt.category !== 'auto' ? ` · ${CATEGORY_LABELS[prompt.category]}` : ''} · {versions.length} {versions.length === 1 ? 'version' : 'versions'} · Latest {displayDate(latestDate(versions))}</small></span><ChevronDown size={18} aria-hidden="true" /></summary><div className="journal-prompt-body"><p className="journal-original-prompt">{prompt.question}</p><div className="journal-prompt-actions"><button type="button" className="button secondary write-prompt-version" onClick={() => onWrite(prompt.id)}><NotebookPen size={16} aria-hidden="true" /> Write another version</button><button className="button secondary" type="button" onClick={() => onEditPrompt(prompt)}><Pencil size={16} aria-hidden="true" /> Edit prompt</button></div><div className="journal-list">{versions.slice(0, 3).map(entry)}</div>{versions.length > 3 && <details className="earlier-versions"><summary>Show {versions.length - 3} earlier versions</summary><div className="journal-list">{versions.slice(3).map(entry)}</div></details>}</div></details>)}{legacy.length > 0 && <section className="legacy-journal"><h2>Older entries without a prompt</h2><p>These entries are kept exactly as saved. Add a prompt to organise each one with related versions.</p><div className="journal-list">{legacy.map(entry)}</div></section>}</div> : <div className="empty-state"><BookOpen aria-hidden="true" size={44} strokeWidth={1.2} /><h2>{query || task !== 'all' ? 'No pages found here yet.' : 'Your first page is waiting for you.'}</h2><p>{query || task !== 'all' ? 'Try a different keyword or view all types.' : 'Save a prompt and your first version to begin.'}</p>{query || task !== 'all' ? <button className="button secondary" onClick={() => { setQuery(''); setTask('all'); }}>Clear filters</button> : <a className="button primary" href="#home">Write first piece <ArrowRight aria-hidden="true" size={17} /></a>}</div>}</section>;
}
function download(value: string, filename: string, type: string) { const url = URL.createObjectURL(new Blob([value], { type })); const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
export default App;
