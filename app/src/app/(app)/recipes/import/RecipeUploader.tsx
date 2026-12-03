'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { browserClient } from '@/lib/supabase/client';
import { EXT_BY_TYPE, MAX_FILE_BYTES, isAllowedType, signatureMatches } from '@/lib/invoices/files';
import { PHOTO_ACCEPT, preparePhoto } from '@/lib/uploads/photo';
import { kickRecipeImports, startImport, submitImport } from './actions';

type Item = { file: File; state: 'ready' | 'uploading' | 'done' | 'error'; message?: string };

export function RecipeUploader() {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function add(list: FileList | null) {
    setError(null);
    if (!list) return;
    const next = [...items];
    for (const original of Array.from(list)) {
      // iPhone HEIC, other image types and big phone photos become a JPEG here instead of being refused.
      const ready = await preparePhoto(original);
      if ('error' in ready) { setError(ready.error); continue; }
      const f = ready.file;
      if (!isAllowedType(f.type)) { setError(`“${f.name}” isn’t a photo or PDF.`); continue; }
      if (f.size > MAX_FILE_BYTES) { setError(`“${f.name}” is larger than 10 MB.`); continue; }
      if (!signatureMatches(f.type, new Uint8Array(await f.slice(0, 12).arrayBuffer()))) { setError(`“${f.name}” doesn’t look like a valid file.`); continue; }
      next.push({ file: f, state: 'ready' });
    }
    setItems(next.slice(0, 50));
    if (inputRef.current) inputRef.current.value = '';
  }

  async function upload() {
    setBusy(true);
    setError(null);
    const batch = crypto.randomUUID();
    const supabase = browserClient();
    for (const [i, it] of items.entries()) {
      if (it.state === 'done') continue;
      setItems((cur) => cur.map((x, k) => (k === i ? { ...x, state: 'uploading' } : x)));
      try {
        const s = await startImport(it.file.name, it.file.type, batch);
        if (!s.ok) throw new Error(s.error);
        const ext = EXT_BY_TYPE[it.file.type as keyof typeof EXT_BY_TYPE];
        const { error: upErr } = await supabase.storage.from('imports').upload(`${s.orgId}/${s.importId}/0.${ext}`, it.file, { contentType: it.file.type });
        if (upErr) throw new Error('Upload failed. Check your connection.');
        const sub = await submitImport(s.importId);
        if (!sub.ok) throw new Error(sub.error);
        setItems((cur) => cur.map((x, k) => (k === i ? { ...x, state: 'done' } : x)));
      } catch (e) {
        setItems((cur) => cur.map((x, k) => (k === i ? { ...x, state: 'error', message: (e as Error).message } : x)));
      }
    }
    await kickRecipeImports();
    setBusy(false);
    setItems((cur) => cur.filter((x) => x.state !== 'done'));
    router.refresh();
  }

  return (
    <div className="uploader">
      <label className={`dropzone${busy ? ' disabled' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!busy) void add(e.dataTransfer.files); }}>
        <input ref={inputRef} type="file" multiple accept={PHOTO_ACCEPT} className="sr-only" onChange={(e) => void add(e.target.files)} disabled={busy} />
        <strong>Choose recipe photos or PDFs</strong>
        <span className="muted">One file can hold many recipes (e.g. a binder PDF). Up to 50 files, 10 MB each.</span>
      </label>
      {items.length > 0 && (
        <ol className="file-list">{items.map((it, i) => (
          <li key={`${it.file.name}-${i}`} className={`state-${it.state}`}>
            <span className="file-name">{it.file.name}</span>
            <span className="file-state">{it.state === 'uploading' ? 'Uploading…' : it.state === 'error' ? <span className="err-msg">{it.message}</span> : ''}</span>
            {!busy && <button type="button" className="link-btn" onClick={() => setItems(items.filter((_, k) => k !== i))}>Remove</button>}
          </li>
        ))}</ol>
      )}
      {error && <p className="form-status err" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn" disabled={busy || !items.length} onClick={upload}>{busy ? 'Uploading…' : `Import ${items.length || ''} file${items.length === 1 ? '' : 's'}`}</button>
      </div>
    </div>
  );
}

/** Keeps reading moving and refreshes the list while files are being read. */
export function ImportPoller() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(async () => { if (document.hidden) return; try { await kickRecipeImports(); } catch { /* retry next tick */ } router.refresh(); }, 5000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
