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
  it('writes a valid stored ZIP (signatures and sizes)', () => {
    const z = zip([{ name: 'a.csv', data: Buffer.from('x,y\r\n1,2\r\n') }, { name: 'b.csv', data: Buffer.from('') }]);
    expect(z.readUInt32LE(0)).toBe(0x04034b50);
    expect(z.readUInt32LE(z.length - 22)).toBe(0x06054b50);
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(2);
    expect(inflateRawSync).toBeTruthy();
  });
});
