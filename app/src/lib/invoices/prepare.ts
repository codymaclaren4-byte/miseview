import 'server-only';
import sharp from 'sharp';

// Claude downsamples images whose long edge exceeds ~1568 px, so larger photos only
// cost upload time. Phone photos also carry EXIF rotation that must be applied first.
export const MAX_IMAGE_EDGE = 1568;

/**
 * Normalizes an invoice photo for reading: applies EXIF rotation, scales the long edge
 * to MAX_IMAGE_EDGE (never enlarges), and re-encodes as high-quality JPEG.
 * PDFs are passed through unchanged. The original file in storage is never modified.
 */
export async function prepareForReading(file: { contentType: string; data: Buffer }) {
  if (file.contentType === 'application/pdf') return file;
  const data = await sharp(file.data, { failOn: 'none' })
    .rotate()
    .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }) // transparent screenshots: white paper, not black
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
  return { contentType: 'image/jpeg', data };
}
