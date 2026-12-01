import { describe, expect, it } from 'vitest';
import { safeNext } from './validation';

describe('safeNext', () => {
  it.each([['/invoices'], ['/invoices?status=done#x'], ['/recipes/abc']])('keeps %s', (p) => expect(safeNext(p)).toBe(p));
  it.each([
    ['https://evil.com'], ['//evil.com'], ['/\\evil.com'], ['/\t/evil.com'], ['/\n/evil.com'], ['\\\\evil.com'],
    ['javascript:alert(1)'], ['evil.com'], [''], [null], [42],
  ])('rejects %s', (p) => expect(safeNext(p, '/home')).toBe('/home'));
});
