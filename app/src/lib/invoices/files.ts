// Upload rules shared by the browser (early feedback) and the server (enforcement).
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 20;
export const MAX_PAGES = 30;
export const EXT_BY_TYPE = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
} as const;
export type AllowedType = keyof typeof EXT_BY_TYPE;
export const TYPE_BY_EXT: Record<string, AllowedType> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
export const isAllowedType = (t: string): t is AllowedType => t in EXT_BY_TYPE;

/** Checks the first bytes match the declared type (a renamed .exe won't pass as a .jpg). */
export function signatureMatches(type: AllowedType, head: Uint8Array): boolean {
  const hex = Array.from(head.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
  const ascii = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  switch (type) {
    case 'image/jpeg': return hex.startsWith('ffd8ff');
    case 'image/png': return hex.startsWith('89504e470d0a1a0a');
    case 'image/webp': return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'application/pdf': return ascii(0, 5) === '%PDF-';
  }
}
