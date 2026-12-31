import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { LogOut, RefreshCw, UserRound } from 'lucide-react';
import { applyImport, readBackupFile, readBrowserBackup } from './importBackup';
import { supabase } from './client';
import { CloudWorkspace } from './workspace';
import './account.css';

type Renderer = (workspace: CloudWorkspace | undefined, account: ReactNode, instance: string) => ReactNode;
type AuthMode = 'sign-in' | 'register' | 'forgot' | 'reset';
type AccountAction = 'sign-out' | 'sync' | 'import';
const errorText = (error: unknown) => (error as { message?: string })?.message || 'The request could not be completed. Please try again.';

function AuthForm({ recovery = false }: { recovery?: boolean }) {
  const [mode, setMode] = useState<AuthMode>(recovery ? 'reset' : 'sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const title = { 'sign-in': 'Sign in', register: 'Create an account', forgot: 'Reset password', reset: 'Save new password' }[mode];

  function switchMode(next: AuthMode) { setMode(next); setPassword(''); setError(''); setMessage(''); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (mode === 'reset') {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        location.replace('/#settings');
      } else if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/reset-password` });
        if (error) throw error;
        setMessage('If an account uses that email, you will receive a password reset link.');
      } else if (mode === 'register') {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: `${location.origin}/#settings` } });
        if (error) throw error;
        if (!data.session) { switchMode('sign-in'); setMessage('Check your inbox for the confirmation link.'); }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      }
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  return <section className="settings-group account-panel" aria-labelledby="account-heading">
    <h2 id="account-heading">{recovery ? 'Choose a new password' : 'Your account'}</h2>
    {!recovery && <p className="settings-intro">Sign in to sync your writing and bring saved work from this browser into your account.</p>}
    <form className="account-form" onSubmit={submit}>
      {mode !== 'reset' && <label>Email<input type="email" name="email" value={email} autoComplete="username" required onChange={e => setEmail(e.target.value)} /></label>}
      {mode !== 'forgot' && <label>{mode === 'reset' ? 'New password' : 'Password'}<input type="password" name="password" value={password} required minLength={mode === 'sign-in' ? undefined : 8}
        autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} onChange={e => setPassword(e.target.value)} /></label>}
      <div className="account-actions">
        <button className="button primary" disabled={busy} type="submit">{busy ? 'Working…' : title}</button>
        {mode === 'sign-in' ? <>
          <button className="text-button" type="button" disabled={busy} onClick={() => switchMode('register')}>Create an account</button>
          <button className="text-button" type="button" disabled={busy} onClick={() => switchMode('forgot')}>Forgot password?</button>
        </> : mode !== 'reset' && <button className="text-button" disabled={busy} type="button" onClick={() => switchMode('sign-in')}>Back to sign in</button>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p role="status" className="account-status">{message}</p>}
    </form>
  </section>;
}

function ConnectedAccount({ session, render }: { session: Session; render: Renderer }) {
  const [workspace, setWorkspace] = useState<CloudWorkspace>();
  const [generation, setGeneration] = useState(0);
  const [activeAction, setActiveAction] = useState<AccountAction>();
  const [error, setError] = useState<{ action: AccountAction; message: string }>();
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof readBrowserBackup>>>();
  const browse = useRef<HTMLInputElement>(null);
  const owner = session.user.id;
  const busy = !!activeAction;
  const status = useSyncExternalStore(workspace?.subscribe ?? idleSubscribe, workspace?.getStatus ?? emptyStatus);

  useEffect(() => {
    let active = true;
    CloudWorkspace.load(owner).then(value => { if (active) setWorkspace(value); }, err => { if (active) setError({ action: 'sync', message: errorText(err) }); });
    return () => { active = false; };
  }, [owner]);

  async function perform(action: AccountAction, run: () => Promise<void>) {
    if (busy) return;
    setActiveAction(action);
    setError(undefined);
    setNotice('');
    try { await run(); } catch (err) { setError({ action, message: errorText(err) }); } finally { setActiveAction(undefined); }
  }

  async function reload(useCloudDrafts = false) {
    if (workspace) await workspace.flushDrafts();
    if (useCloudDrafts) workspace?.discardPendingAfterBackup();
    const loaded = await CloudWorkspace.load(owner);
    setWorkspace(loaded);
    setGeneration(value => value + 1);
    if (useCloudDrafts) setNotice('Cloud drafts loaded. A copy of this device’s unsynced drafts is available below.');
  }

  async function signOut() {
    if (workspace) await workspace.flushDrafts();
    const { error } = await supabase!.auth.signOut({ scope: 'local' });
    if (error) throw error;
  }

  const signOutButton = (
    <button type="button" className="button account-sign-out" disabled={busy} onClick={() => void perform('sign-out', signOut)}>
      <LogOut aria-hidden="true" size={17} />
      {activeAction === 'sign-out' ? 'Signing out…' : 'Sign out'}
    </button>
  );

  if (!workspace) return <main className="account-loading" aria-busy={!error || busy}>
    <h1>Your account workspace</h1>
    {error ? <p role="alert" className="form-error">{error.message}</p> : <p role="status">Loading your saved writing…</p>}
    <div className="account-actions">
      {error && <button type="button" className="button primary" disabled={busy} onClick={() => void perform('sync', reload)}>Try again</button>}
      {signOutButton}
    </div>
  </main>;

  const recovered = workspace.recoveredDrafts() ?? (workspace.readDrafts().recovered?.length ? JSON.stringify(workspace.readDrafts().recovered, null, 2) : null);
  const panel = <section className="settings-group account-panel" aria-labelledby="account-heading">
    <h2 id="account-heading">Your account</h2>
    <div className="account-identity">
      <div className="account-profile">
        <span className="account-profile-icon"><UserRound aria-hidden="true" size={20} /></span>
        <p className="account-email">{session.user.email}</p>
      </div>
      {signOutButton}
    </div>
    {error?.action === 'sign-out' && <p role="alert" className="form-error">{error.message}</p>}
    <section className="account-sync" aria-labelledby="account-sync-heading">
      <div className="account-sync-controls">
        <div>
          <h3 id="account-sync-heading">Writing sync</h3>
          <p className="settings-intro">Load the latest writing saved to your account.</p>
        </div>
        <button type="button" className="button secondary" disabled={busy} onClick={() => void perform('sync', reload)}>
          <RefreshCw aria-hidden="true" size={16} /> Refresh synced writing
        </button>
      </div>
      {status && <p role="status" className="account-status">{status}</p>}
      {workspace.hasPendingDrafts() && <div className="account-actions">
        <button className="text-button" disabled={busy} onClick={() => void perform('sync', workspace.flushDrafts)}>Retry draft sync</button>
        <button className="text-button" disabled={busy} onClick={() => void perform('sync', () => reload(true))}>Keep a local draft copy and use cloud drafts</button>
      </div>}
      {error?.action === 'sync' && <p role="alert" className="form-error">{error.message}</p>}
    </section>
    <div className="account-import">
      <h3>Bring in your older writing</h3>
      <p className="settings-intro">Review the work saved on this browser or choose a Writing Award backup. The original stays available as a local copy.</p>
      <div className="account-actions">
        <button className="button secondary" disabled={busy} onClick={() => void perform('import', async () => setPreview(await readBrowserBackup()))}>Review browser data</button>
        <button className="text-button" disabled={busy} onClick={() => browse.current?.click()}>Choose a backup file</button>
        <input ref={browse} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-label="Writing Award backup file"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void perform('import', async () => setPreview(await readBackupFile(await file.text())));
          }} />
      </div>
      {preview && <div className="account-import-preview">
        <p><strong>{preview.progress.prompts.length} prompts · {preview.progress.essays.length} versions · {preview.drafts.length} drafts · {Object.keys(preview.images).length} images</strong></p>
        <p>{preview.progress.pieces} saved pieces · Destination: {session.user.email}</p>
        {!!preview.missing.length && <p role="status">{preview.missing.length} image files are missing from this copy. You can still import the available writing.</p>}
        <div className="account-actions">
          <button className="button primary" disabled={busy || (!preview.progress.essays.length && !preview.progress.prompts.length && !preview.drafts.length && !preview.progress.pieces)}
            onClick={() => void perform('import', async () => {
              const result = await applyImport(workspace, preview);
              setPreview(undefined);
              if (!result) { setNotice('This copy is already in your account.'); return; }
              setGeneration(value => value + 1);
              setNotice(result.conflicts ? 'Writing synced. Conflicting drafts were saved as recovery copies for download.' : 'Your older writing is now in this account.');
            })}>{activeAction === 'import' ? 'Working…' : 'Import into my account'}</button>
          <button className="text-button" disabled={busy} onClick={() => setPreview(undefined)}>Cancel</button>
        </div>
      </div>}
      {recovered && <a className="text-button" download="writing-award-recovered-drafts.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(recovered)}`}>Download recovered drafts</a>}
      {notice && <p role="status" className="account-status">{notice}</p>}
      {error?.action === 'import' && <p role="alert" className="form-error">{error.message}</p>}
    </div>
  </section>;
  return render(workspace, panel, `${owner}:${generation}`);
}

const idleSubscribe = () => () => {};
const emptyStatus = () => '';

export function AccountRoot({ render }: { render: Renderer }) {
  const [session, setSession] = useState<Session | null>();
  const [recovery, setRecovery] = useState(() => location.pathname === '/reset-password');
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event, value) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(value);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (!supabase) return render(undefined, undefined, 'guest');
  if (session === undefined) return <main className="account-loading" role="status">Opening Writing Award…</main>;
  if (recovery) return <main className="account-loading">{session ? <AuthForm recovery /> : <p>The password reset link has expired. <a className="text-button" href="/#settings">Request a new link</a></p>}</main>;
  if (!session) return render(undefined, <AuthForm />, 'guest');
  return <ConnectedAccount key={session.user.id} session={session} render={render} />;
}
