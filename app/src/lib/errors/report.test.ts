import { describe, expect, it } from 'vitest';
import { isAdmin, scrub, scrubPath } from './scrub';

describe('error scrubbing', () => {
  it('removes emails, secrets, tokens and long numbers', () => {
    const s = scrub('Failed for jane.doe@cafe.com with key sk_test_abcdefghijklmnop and token aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY2z card 4242424242424242');
    expect(s).not.toMatch(/jane|cafe\.com|sk_test|aB3dE5|4242424242/);
    expect(s).toContain('[email]');
    expect(s).toContain('[secret]');
  });
  it('page addresses lose invite links, ids, tokens and query strings', () => {
    expect(scrubPath('/invite/Zx9_k2LmQ4rT8vW1yB3nC5dF7gH0jK2m')).toBe('/invite/:token');
    expect(scrubPath('/invite/short')).toBe('/invite/:token');
    expect(scrubPath('/invoices/0b0d3c1e-5f2a-4c7b-9e8d-1a2b3c4d5e6f?x=1')).toBe('/invoices/:id');
    expect(scrubPath('/auth/callback?code=secret123&next=/')).toBe('/auth/callback');
    expect(scrubPath('/reset/aB3dE5fG7hJ9kL1mN3pQ5rS7tU9')).toBe('/reset/:token');
    expect(scrubPath('/menu')).toBe('/menu');
    expect(scrubPath(null)).toBeNull();
  });
  it('admin list comes from ADMIN_EMAILS', () => {
    process.env.ADMIN_EMAILS = 'owner@example.test, Other@Example.test';
    expect(isAdmin('other@example.test')).toBe(true);
    expect(isAdmin('someone@example.test')).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });
});
