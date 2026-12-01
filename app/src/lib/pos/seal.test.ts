import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { seal, unseal } from './seal';

const key = randomBytes(32).toString('base64');
describe('POS token sealing', () => {
  it('round-trips and never contains the token in clear text', () => {
    const s = seal('EAAA-synthetic-token', key);
    expect(s).not.toContain('synthetic');
    expect(unseal(s, key)).toBe('EAAA-synthetic-token');
    expect(seal('same', key)).not.toBe(seal('same', key)); // fresh IV each time
  });
  it('rejects tampering, a wrong key, and a missing key', () => {
    const s = seal('tok', key);
    const parts = s.split('.'); parts[3] = Buffer.from('x').toString('base64url');
    expect(() => unseal(parts.join('.'), key)).toThrow();
    expect(() => unseal(s, randomBytes(32).toString('base64'))).toThrow();
    expect(() => seal('tok', '')).toThrow(/POS_TOKEN_KEY/);
  });
});

describe('POS token sealing, empty values', () => {
  it('round-trips an empty string', () => {
    const k = randomBytes(32).toString('base64');
    expect(unseal(seal('', k), k)).toBe('');
  });
});
