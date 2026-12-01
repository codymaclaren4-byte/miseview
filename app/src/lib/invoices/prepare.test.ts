import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { MAX_IMAGE_EDGE, prepareForReading } from './prepare';

describe('prepareForReading', () => {
  it('applies phone EXIF rotation and scales a 12 MP photo to the readable size', async () => {
    // Landscape pixels tagged "rotate 90°" (orientation 6), as many phones save portrait photos.
    const raw = await sharp({ create: { width: 4032, height: 3024, channels: 3, background: '#ffffff' } })
      .jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const out = await prepareForReading({ contentType: 'image/jpeg', data: raw });
    const meta = await sharp(out.data).metadata();
    expect(out.contentType).toBe('image/jpeg');
    expect(meta.height).toBe(MAX_IMAGE_EDGE); // now portrait
    expect(meta.width).toBe(1176);
    expect(meta.orientation ?? 1).toBe(1);
    expect(out.data.length).toBeLessThan(raw.length);
  });

  it('does not enlarge small images and converts PNG to JPEG', async () => {
    const raw = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#eeeeee' } }).png().toBuffer();
    const out = await prepareForReading({ contentType: 'image/png', data: raw });
    const meta = await sharp(out.data).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([800, 600, 'jpeg']);
  });

  it('passes PDFs through untouched', async () => {
    const pdf = Buffer.from('%PDF-1.7 synthetic');
    const out = await prepareForReading({ contentType: 'application/pdf', data: pdf });
    expect(out.data).toBe(pdf);
  });
});
