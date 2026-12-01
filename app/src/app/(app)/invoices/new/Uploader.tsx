'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { browserClient } from '@/lib/supabase/client';
import { EXT_BY_TYPE, MAX_FILE_BYTES, MAX_FILES, isAllowedType, signatureMatches } from '@/lib/invoices/files';
import { startInvoice, submitInvoice } from '../actions';

type Loc = { id: string; name: string };

export function Uploader({ locations }: { locations: Loc[] }) {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = progress !== null;

  async function addFiles(list: FileList | null) {
    setError(null);
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (!isAllowedType(f.type)) { setError(`“${f.name}” isn’t a photo (JPEG, PNG, WebP) or PDF.`); continue; }
      if (f.size > MAX_FILE_BYTES) { setError(`“${f.name}” is larger than 10 MB.`); continue; }
      const head = new Uint8Array(await f.slice(0, 12).arrayBuffer());
      if (!signatureMatches(f.type, head)) { setError(`“${f.name}” doesn’t look like a valid ${f.type === 'application/pdf' ? 'PDF' : 'image'}.`); continue; }
      next.push(f);
    }
    if (next.length > MAX_FILES) { setError(`Add at most ${MAX_FILES} files per invoice.`); }
    setFiles(next.slice(0, MAX_FILES));
    if (inputRef.current) inputRef.current.value = '';
  }

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= files.length) return;
    const next = [...files];
    [next[i], next[j]] = [next[j], next[i]];
    setFiles(next);
  };

  async function upload() {
    setError(null);
    if (!files.length) { setError('Add at least one page.'); return; }
    if (!locationId) { setError('Choose a location.'); return; }
    setProgress('Preparing…');
    const start = await startInvoice(locationId);
    if (!start.ok) { setError(start.error); setProgress(null); return; }
    const supabase = browserClient();
    for (const [i, f] of files.entries()) {
      setProgress(`Uploading page ${i + 1} of ${files.length}…`);
      const ext = EXT_BY_TYPE[f.type as keyof typeof EXT_BY_TYPE];
      const { error: upErr } = await supabase.storage.from('invoices')
        .upload(`${start.orgId}/${start.invoiceId}/${i}.${ext}`, f, { contentType: f.type, upsert: false });
      if (upErr) { setError('Upload failed. Please check your connection and try again.'); setProgress(null); return; }
    }
    setProgress('Checking files…');
    const sub = await submitInvoice(start.invoiceId);
    if (!sub.ok) { setError(sub.error); setProgress(null); return; }
    router.push(`/invoices/${start.invoiceId}`);
  }

  return (
    <div className="uploader">
      {locations.length > 1 && (
        <label className="f" htmlFor="loc">
          <span>Location</span>
          <select id="loc" value={locationId} onChange={(e) => setLocationId(e.target.value)} disabled={busy}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}

      <label className={`dropzone${busy ? ' disabled' : ''}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); if (!busy) void addFiles(e.dataTransfer.files); }}>
        <input ref={inputRef} type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => void addFiles(e.target.files)} disabled={busy} className="sr-only" />
        <strong>Choose files or take photos</strong>
        <span className="muted">or drag them here</span>
      </label>

      {files.length > 0 && (
        <ol className="file-list">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span className="file-name">Page {i + 1}: {f.name}</span>
              <span className="file-size tnum">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
              <span className="file-actions">
                <button type="button" className="link-btn" onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label={`Move page ${i + 1} up`}>Up</button>
                <button type="button" className="link-btn" onClick={() => move(i, 1)} disabled={busy || i === files.length - 1} aria-label={`Move page ${i + 1} down`}>Down</button>
                <button type="button" className="link-btn" onClick={() => setFiles(files.filter((_, k) => k !== i))} disabled={busy}>Remove</button>
              </span>
            </li>
          ))}
        </ol>
      )}

      {error && <p className="form-status err" role="alert">{error}</p>}
      {progress && <p className="form-status" role="status">{progress}</p>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={upload} disabled={busy || files.length === 0}>
          {busy ? 'Uploading…' : `Upload ${files.length > 1 ? `${files.length} pages` : 'invoice'}`}
        </button>
      </div>
    </div>
  );
}
