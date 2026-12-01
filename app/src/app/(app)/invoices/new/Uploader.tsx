'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { browserClient } from '@/lib/supabase/client';
import { EXT_BY_TYPE, MAX_FILE_BYTES, MAX_FILES, isAllowedType, signatureMatches } from '@/lib/invoices/files';
import { kickQueue, startInvoice, submitInvoice } from '../actions';

type Loc = { id: string; name: string };
type Mode = 'separate' | 'pages';
type Item = { file: File; state: 'ready' | 'uploading' | 'done' | 'error'; message?: string };

const MAX_BULK = 100;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024; // per invoice (several pages of one invoice)
const SHRINK_EDGE = 3000;

/**
 * Phone photos can be over 10 MB, and iPhones may hand over HEIC. Decode in the browser (with the photo's rotation),
 * shrink to a size the reader needs anyway, and upload as JPEG. Returns null if this browser can't open the photo.
 */
async function shrinkPhoto(f: File): Promise<File | null> {
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const scale = Math.min(1, SHRINK_EDGE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    if (!blob || blob.size > MAX_FILE_BYTES) return null;
    return new File([blob], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return null; }
}
const isHeic = (f: File) => /image\/hei[cf]/i.test(f.type) || /\.(heic|heif)$/i.test(f.name);
const PARALLEL_UPLOADS = 3;

export function Uploader({ locations }: { locations: Loc[] }) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [mode, setMode] = useState<Mode>('separate');
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const limit = mode === 'pages' ? MAX_FILES : MAX_BULK;

  async function addFiles(list: FileList | null) {
    setError(null);
    if (!list) return;
    const next = [...items];
    const problems: string[] = [];
    for (const original of Array.from(list)) {
      let f = original;
      // Big phone photos and iPhone HEIC photos: shrink/convert here instead of refusing them.
      if ((isHeic(f) || (f.type.startsWith('image/') && f.size > MAX_FILE_BYTES))) {
        const shrunk = await shrinkPhoto(f);
        if (!shrunk) {
          problems.push(isHeic(f)
            ? `“${f.name}” is an iPhone HEIC photo this browser can’t open. Take the photo from this page, or set iPhone Settings › Camera › Formats to “Most Compatible”.`
            : `“${f.name}” is too large to upload. Try a smaller photo.`);
          continue;
        }
        f = shrunk;
      }
      if (!isAllowedType(f.type)) { problems.push(`“${f.name}” isn’t a photo (JPEG, PNG, WebP) or PDF.`); continue; }
      if (f.size > MAX_FILE_BYTES) { problems.push(`“${f.name}” is larger than 10 MB.`); continue; }
      const head = new Uint8Array(await f.slice(0, 12).arrayBuffer());
      if (!signatureMatches(f.type, head)) { problems.push(`“${f.name}” doesn’t look like a valid ${f.type === 'application/pdf' ? 'PDF' : 'image'}.`); continue; }
      next.push({ file: f, state: 'ready' });
    }
    if (next.length > limit) problems.push(`Add at most ${limit} files at a time.`);
    if (mode === 'pages' && next.slice(0, limit).reduce((n, it) => n + it.file.size, 0) > MAX_TOTAL_BYTES) problems.push('These pages are over 24 MB together. Use fewer or smaller photos for one invoice.');
    setItems(next.slice(0, limit));
    if (problems.length) setError(problems.slice(0, 3).join(' ') + (problems.length > 3 ? ` (+${problems.length - 3} more)` : ''));
    if (inputRef.current) inputRef.current.value = '';
  }

  const update = (i: number, patch: Partial<Item>) => setItems((cur) => cur.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
  };

  async function uploadFiles(invoice: { invoiceId: string; orgId: string }, files: File[]) {
    const supabase = browserClient();
    for (const [i, f] of files.entries()) {
      const ext = EXT_BY_TYPE[f.type as keyof typeof EXT_BY_TYPE];
      const { error: upErr } = await supabase.storage.from('invoices')
        .upload(`${invoice.orgId}/${invoice.invoiceId}/${i}.${ext}`, f, { contentType: f.type, upsert: false });
      if (upErr) throw new Error('Upload failed. Check your connection and try again.');
    }
  }

  async function uploadAsOneInvoice() {
    const start = await startInvoice(locationId);
    if (!start.ok) throw new Error(start.error);
    setItems((cur) => cur.map((it) => ({ ...it, state: 'uploading' })));
    await uploadFiles(start, items.map((it) => it.file));
    const sub = await submitInvoice(start.invoiceId);
    if (!sub.ok) throw new Error(sub.error);
    router.push(`/invoices/${start.invoiceId}`);
  }

  async function uploadSeparately() {
    const batchId = crypto.randomUUID();
    let next = 0;
    let ok = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        if (items[i].state === 'done') { ok++; continue; }
        update(i, { state: 'uploading', message: undefined });
        try {
          const start = await startInvoice(locationId, batchId);
          if (!start.ok) throw new Error(start.error);
          await uploadFiles(start, [items[i].file]);
          const sub = await submitInvoice(start.invoiceId, { startReading: false });
          if (!sub.ok) throw new Error(sub.error);
          update(i, { state: 'done' });
          ok++;
        } catch (e) {
          update(i, { state: 'error', message: (e as Error).message });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_UPLOADS, items.length) }, worker));
    await kickQueue();
    if (ok === items.length) router.push(`/invoices?batch=${batchId}`);
    else setError(`${ok} of ${items.length} uploaded. Fix or remove the ones marked below, then upload again.`);
  }

  async function upload() {
    setError(null);
    if (!items.length) { setError('Add at least one file.'); return; }
    if (!locationId) { setError('Choose a location.'); return; }
    setBusy(true);
    try {
      if (mode === 'pages') await uploadAsOneInvoice();
      else await uploadSeparately();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const pending = items.filter((it) => it.state !== 'done').length;
  const label = items.length === 0 ? 'Upload invoices' : mode === 'pages'
    ? `Upload ${items.length > 1 ? `${items.length} pages as one invoice` : 'invoice'}`
    : `Upload ${pending || items.length} invoice${(pending || items.length) === 1 ? '' : 's'}`;

  return (
    <div className="uploader">
      <fieldset className="f mode" disabled={busy}>
        <legend>What are you uploading?</legend>
        <div className="choice-row">
          <label className="choice"><input type="radio" name="mode" checked={mode === 'separate'} onChange={() => setMode('separate')} />
            <span>Several invoices or receipts: one file each</span></label>
          <label className="choice"><input type="radio" name="mode" checked={mode === 'pages'} onChange={() => setMode('pages')} />
            <span>One invoice with several pages, or a long receipt in several photos</span></label>
        </div>
      </fieldset>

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
        <input ref={inputRef} type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
          onChange={(e) => void addFiles(e.target.files)} disabled={busy} className="sr-only" />
        <strong>Choose files or take photos</strong>
        <span className="muted">or drag them here · up to {limit} files, 10 MB each</span>
      </label>

      {items.length > 0 && (
        <ol className="file-list">
          {items.map((it, i) => (
            <li key={`${it.file.name}-${i}`} className={`state-${it.state}`}>
              <span className="file-name">{mode === 'pages' ? `Page ${i + 1}: ` : ''}{it.file.name}</span>
              <span className="file-size tnum">{(it.file.size / 1024 / 1024).toFixed(1)} MB</span>
              <span className="file-state">
                {it.state === 'uploading' && 'Uploading…'}
                {it.state === 'done' && 'Uploaded'}
                {it.state === 'error' && <span className="err-msg">{it.message}</span>}
              </span>
              {!busy && it.state !== 'done' && (
                <span className="file-actions">
                  {mode === 'pages' && <>
                    <button type="button" className="link-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move page ${i + 1} up`}>Up</button>
                    <button type="button" className="link-btn" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`Move page ${i + 1} down`}>Down</button>
                  </>}
                  <button type="button" className="link-btn" onClick={() => setItems(items.filter((_, k) => k !== i))}>Remove</button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}

      {error && <p className="form-status err" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={upload} disabled={busy || items.length === 0 || pending === 0}>
          {busy ? 'Uploading…' : label}
        </button>
        {mode === 'separate' && items.length > 1 && <span className="muted small">They’ll be read a few at a time. You can leave this page once they’re uploaded.</span>}
      </div>
    </div>
  );
}
