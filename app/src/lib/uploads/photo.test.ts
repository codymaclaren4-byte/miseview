import { describe, expect, it } from 'vitest';
import { isHeic, PHOTO_ACCEPT, preparePhoto } from './photo';

const bytes = (s: string) => new Uint8Array([0, 0, 0, 24, ...Array.from(s, (c) => c.charCodeAt(0))]);

describe('iPhone HEIC photos', () => {
  it('recognised by type, name, or the file’s own bytes', () => {
    expect(isHeic('image/heic', 'IMG_0001.HEIC', new Uint8Array())).toBe(true);
    expect(isHeic('', 'IMG_0001.heif', new Uint8Array())).toBe(true);
    expect(isHeic('', 'photo', bytes('ftypheic'))).toBe(true); // no type, no extension (e.g. from Files)
    expect(isHeic('application/octet-stream', 'x', bytes('ftypmif1'))).toBe(true);
    expect(isHeic('image/jpeg', 'a.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
    expect(isHeic('video/mp4', 'clip.mp4', bytes('ftypisom'))).toBe(false); // MP4 shares the box format, not the brand
  });

  it('pickers ask for any image, so iPhones hand over JPEG instead of HEIC', () => {
    expect(PHOTO_ACCEPT).toBe('image/*,application/pdf');
    expect(PHOTO_ACCEPT).not.toMatch(/heic|heif/);
  });

  it('JPEG, PNG and PDF within the limit pass unchanged; other files are refused in plain words', async () => {
    const jpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'a.jpg', { type: 'image/jpeg' });
    expect(await preparePhoto(jpg)).toEqual({ file: jpg });
    const pdf = new File(['%PDF-1.7'], 'inv.pdf', { type: 'application/pdf' });
    expect(await preparePhoto(pdf)).toEqual({ file: pdf });
    expect(await preparePhoto(new File(['hello'], 'notes.txt', { type: 'text/plain' }))).toEqual({ error: '“notes.txt” isn’t a photo or PDF.' });
    // A HEIC this environment can't open (no image decoder here) gets the steps, never a silent failure.
    const heic = new File([bytes('ftypheic')], 'IMG_0002.HEIC', { type: 'image/heic' });
    const r = await preparePhoto(heic);
    expect('error' in r && r.error).toMatch(/IMG_0002\.HEIC” is an iPhone HEIC photo .*Most Compatible/);
  });
});
