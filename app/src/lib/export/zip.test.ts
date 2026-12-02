import { describe, expect, it } from 'vitest';
import { inflateRawSync } from 'node:zlib';
import { toCsv, zip } from './zip';

describe('data export', () => {
  it('CSV escapes quotes/commas and neutralises spreadsheet formulas', () => {
    const csv = toCsv([{ name: 'Beef, "chuck"', note: '=HYPERLINK("x")', qty: -2, j: { a: 1 } }]);
    expect(csv).toContain('"Beef, ""chuck"""');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(',-2,');
  });
  it('writes a valid compressed ZIP that unpacks to the same files', () => {
    const big = Buffer.from('ingredient,price\r\n' + 'Beef chuck,4.25\r\n'.repeat(2000));
    const files = [{ name: 'a.csv', data: big }, { name: 'b.csv', data: Buffer.from('') }, { name: 'é.csv', data: Buffer.from('x') }];
    const z = zip(files);
    expect(z.length).toBeLessThan(big.length / 10); // actually compressed
    expect(z.readUInt32LE(z.length - 22)).toBe(0x06054b50);
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(3);
    // Walk the central directory and unpack every file from its local header.
    let p = z.readUInt32LE(z.length - 22 + 16);
    for (const f of files) {
      expect(z.readUInt32LE(p)).toBe(0x02014b50);
      expect(z.readUInt16LE(p + 10)).toBe(8); // deflate
      const packedSize = z.readUInt32LE(p + 20); const size = z.readUInt32LE(p + 24); const nameLen = z.readUInt16LE(p + 28);
      const local = z.readUInt32LE(p + 42);
      expect(z.subarray(p + 46, p + 46 + nameLen).toString('utf8')).toBe(f.name);
      expect(z.readUInt32LE(local)).toBe(0x04034b50);
      const start = local + 30 + z.readUInt16LE(local + 26);
      const out = inflateRawSync(z.subarray(start, start + packedSize));
      expect(out.length).toBe(size);
      expect(out.equals(f.data)).toBe(true);
      p += 46 + nameLen;
    }
  });
});
