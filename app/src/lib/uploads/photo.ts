// Getting phone photos ready to upload, in the browser (invoices and recipe imports).
//
// iPhone HEIC: the file pickers ask for images in general (accept="image/*"), not HEIC by name, so an iPhone converts
// HEIC photos to JPEG itself when they're picked. A HEIC that still arrives (dragged in on a computer, or from Files)
// is opened by the browser where it can (Safari on Mac/iPhone) and saved as JPEG. No HEIC decoder is shipped with
// MiseView (licensing/patents), so other browsers get clear steps instead. The server only ever receives JPEG, PNG,
// WebP or PDF (lib/invoices/files.ts), checked again there.
import { MAX_FILE_BYTES, isAllowedType } from '@/lib/invoices/files';

/** File picker types: any image (lets iPhones hand over JPEG instead of HEIC) or PDF. */
export const PHOTO_ACCEPT = 'image/*,application/pdf';
const SHRINK_EDGE = 3000;
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);

/** HEIC/HEIF by declared type, file name, or the file's own bytes ("ftyp" box with a HEIF brand). */
export function isHeic(type: string, name: string, head: Uint8Array): boolean {
  if (/image\/hei[cf]/i.test(type) || /\.(heic|heif)$/i.test(name)) return true;
  if (head.length < 12) return false;
  const ascii = (a: number, b: number) => String.fromCharCode(...head.slice(a, b));
  return ascii(4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(8, 12).toLowerCase());
}

export const HEIC_HELP = 'is an iPhone HEIC photo this browser can’t open. Upload it from the iPhone itself (it’s converted automatically), open this page in Safari, or set iPhone Settings › Camera › Formats to “Most Compatible”.';

/** Decode (with the photo's rotation), shrink to what the reader needs, and save as JPEG. Null if the browser can't open it. */
async function toJpeg(f: File): Promise<File | null> {
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const scale = Math.min(1, SHRINK_EDGE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    if (!blob || blob.size > MAX_FILE_BYTES) return null;
    return new File([blob], (f.name.replace(/\.[^.]+$/, '') || 'photo') + '.jpg', { type: 'image/jpeg' });
  } catch { return null; }
}

/**
 * Makes a picked file uploadable: JPEG/PNG/WebP/PDF within the size limit pass as they are; HEIC, other image types
 * the browser can open (e.g. GIF, AVIF) and photos over 10 MB become a JPEG. Returns a plain-language problem otherwise.
 */
export async function preparePhoto(f: File): Promise<{ file: File } | { error: string }> {
  const head = new Uint8Array(await f.slice(0, 12).arrayBuffer());
  const heic = isHeic(f.type, f.name, head);
  if (!heic && isAllowedType(f.type) && f.size <= MAX_FILE_BYTES) return { file: f };
  if (heic || f.type.startsWith('image/')) {
    const jpg = await toJpeg(f);
    if (jpg) return { file: jpg };
    return { error: heic ? `“${f.name}” ${HEIC_HELP}` : f.size > MAX_FILE_BYTES ? `“${f.name}” is too large to upload. Try a smaller photo.` : `“${f.name}” is a kind of image this browser can’t open. Use a JPEG or PNG photo.` };
  }
  return { error: f.size > MAX_FILE_BYTES ? `“${f.name}” is larger than 10 MB.` : `“${f.name}” isn’t a photo or PDF.` };
}
