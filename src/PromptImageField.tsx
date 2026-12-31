import { useContext, useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Clipboard, ImagePlus, X } from 'lucide-react';
import { deletePromptImage, imageSource, loadPromptImage, PromptImageOwner, readPromptImage, storePromptImage } from './promptImages';
import { IMAGE_TYPES } from './scoring/types';
import type { TaskImage } from './scoring/types';
import './promptImages.css';

export function useStoredPromptImage(id?: string) {
  const owner = useContext(PromptImageOwner);
  const [loaded, setLoaded] = useState<{ id: string; image?: TaskImage }>();
  useEffect(() => {
    if (!id) return;
    let active = true;
    loadPromptImage(id, owner).then(
      image => { if (active) setLoaded({ id, image }); },
      () => { if (active) setLoaded({ id }); },
    );
    return () => { active = false; };
  }, [id, owner]);
  const loading = !!id && loaded?.id !== id;
  const image = id && loaded?.id === id ? loaded.image : undefined;
  return { loading, image, missing: !!id && !loading && !image };
}

export function PromptImagePreview({ image }: { image: TaskImage }) {
  function viewFullSize() {
    const bytes = Uint8Array.from(atob(image.data), character => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: image.mime_type }));
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return <div className="prompt-image-preview">
    <img src={imageSource(image)} alt="Attached prompt image" />
    <div className="prompt-image-links">
      <button className="text-button" type="button" onClick={viewFullSize}>View full size</button>
      <a className="text-button" href={imageSource(image)} download="prompt-image">Download image</a>
    </div>
  </div>;
}

export function SavedPromptImage({ id }: { id?: string }) {
  const { image, loading, missing } = useStoredPromptImage(id);
  if (image) return <PromptImagePreview image={image} />;
  if (loading) return <p className="prompt-image-hint" role="status">Loading saved image…</p>;
  if (missing) return <p className="prompt-image-hint" role="status">The saved image is unavailable. You can add it again.</p>;
  return null;
}

type ImageFieldProps = {
  value?: TaskImage | null;
  onChange: (image: TaskImage | null) => void | Promise<void>;
  onReading: (reading: boolean) => void;
  disabled?: boolean;
  loading?: boolean;
  missing?: boolean;
  note?: string;
  children?: ReactNode;
};

export function PromptImageField({ value, onChange, onReading, disabled, loading, missing, note, children }: ImageFieldProps) {
  const fieldRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pasteRef = useRef<HTMLButtonElement>(null);
  const pasteInstructionsId = useId();
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pasteHint, setPasteHint] = useState(false);
  const [pasted, setPasted] = useState(false);
  useEffect(() => {
    if (pasteHint && !busy && !disabled && !loading) pasteRef.current?.focus();
  }, [pasteHint, busy, disabled, loading]);

  async function run(action: () => Promise<void>) {
    if (disabled || loading || working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setPasteHint(false);
    setPasted(false);
    onReading(true);
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not attach the image. Please try again.'); }
    finally {
      working.current = false;
      setBusy(false);
      onReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function importFile(file: File) {
    await onChange(await readPromptImage(file));
  }

  const handlePaste = useEffectEvent((event: ClipboardEvent) => {
    const field = fieldRef.current;
    const form = field?.closest('form');
    const dialog = document.querySelector('dialog[open]');
    if (!field || !form || event.defaultPrevented || disabled || loading || working.current) return;
    if (dialog && !dialog.contains(field)) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (!form.contains(target) && target.closest('form, input, textarea, [contenteditable]')) return;

    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const file = Array.from(clipboard.files).find(item => item.type.startsWith('image/'))
      ?? Array.from(clipboard.items).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
    if (!file) return;
    event.preventDefault();
    void run(async () => {
      await importFile(file);
      setPasted(true);
    });
  });

  useEffect(() => {
    // Listen beyond the image controls so the shortcut works anywhere in the active workspace.
    const onPaste = (event: ClipboardEvent) => handlePaste(event);
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  function pasteFromClipboard() {
    void run(async () => {
      let clipboard: ClipboardItems;
      try { clipboard = await navigator.clipboard.read(); }
      catch { setPasteHint(true); return; }
      for (const item of clipboard) {
        const type = IMAGE_TYPES.find(mime => item.types.includes(mime));
        if (type) {
          const data = await item.getType(type);
          await importFile(new File([data], 'pasted-image', { type }));
          setPasted(true);
          return;
        }
      }
      throw new Error('Copy a PNG, JPEG, or WebP image first.');
    });
  }

  return <div>
    {children}
    <div ref={fieldRef} className="prompt-image-field" role="group" aria-label="Prompt image" aria-busy={busy || loading}
      tabIndex={disabled || busy || loading ? -1 : 0} aria-describedby={pasteInstructionsId}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={event => {
        const file = event.dataTransfer.files[0];
        if (!file) return;
        event.preventDefault();
        void run(() => importFile(file));
      }}>
      <div className="prompt-image-heading"><strong>Prompt image</strong><span>PNG, JPEG, WebP · up to 2 MB</span></div>
      {value && <PromptImagePreview image={value} />}
      <div className="prompt-image-actions">
        <button className="button secondary" type="button" disabled={disabled || busy || loading} onClick={() => fileRef.current?.click()}>
          <ImagePlus size={16} aria-hidden="true" />{value ? 'Change image' : 'Add prompt image'}
        </button>
        <button ref={pasteRef} className="text-button" type="button" aria-disabled={disabled || busy || loading} onClick={pasteFromClipboard}>
          <Clipboard size={16} aria-hidden="true" />Paste image
        </button>
        {(value || missing) && <button className="text-button" type="button" disabled={disabled || busy || loading} onClick={() => void run(async () => { await onChange(null); })}>
          <X size={16} aria-hidden="true" />Remove prompt image
        </button>}
      </div>
      <input ref={fileRef} type="file" className="sr-only" tabIndex={-1} accept={IMAGE_TYPES.join(',')} aria-label="Upload prompt image"
        disabled={disabled || busy || loading} onChange={event => {
          const file = event.target.files?.[0];
          if (file) void run(() => importFile(file));
        }} />
      <p id={pasteInstructionsId} className="prompt-image-hint">Paste with Ctrl+V or ⌘V, or drop an image here.</p>
      {note && !value && <p className="prompt-image-hint">{note}</p>}
      <div className="prompt-image-status" role="status">{busy || loading ? 'Reading image…' : pasted ? 'Image pasted.' : ''}</div>
      {missing && !error && <p className="prompt-image-hint" role="status">The saved image is unavailable. Add it again or remove it.</p>}
      {pasteHint && <p className="prompt-image-hint" role="status">Use Ctrl+V or ⌘V here to paste your copied image.</p>}
      {error && <p className="prompt-error" role="alert">{error}</p>}
    </div>
  </div>;
}

export function StoredPromptImageField({ id, onChange, ...props }: Omit<ImageFieldProps, 'value' | 'onChange' | 'loading' | 'missing'> & { id?: string; onChange: (id?: string) => void }) {
  const owner = useContext(PromptImageOwner);
  const state = useStoredPromptImage(id);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return <PromptImageField {...props} value={state.image} loading={state.loading} missing={state.missing}
    onChange={async image => {
      let nextId: string | undefined;
      if (image) {
        try { nextId = await storePromptImage(image, owner); }
        catch { throw new Error(owner ? 'Could not upload the image. Check your connection and storage and try again.' : 'Browser storage could not save the image. Free some space or try another browser.'); }
      }
      if (mounted.current) onChange(nextId);
      else if (nextId && !owner) await deletePromptImage(nextId).catch(() => {});
    }} />;
}
