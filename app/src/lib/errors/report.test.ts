import { describe, expect, it } from 'vitest';
import { isAdmin, scrub } from './scrub';

describe('error scrubbing', () => {
  it('removes emails, secrets, tokens and long numbers', () => {
    const s = scrub('Failed for jane.doe@cafe.com with key sk_test_abcdefghijklmnop and token aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY2z card 4242424242424242');
    expect(s).not.toMatch(/jane|cafe\.com|sk_test|aB3dE5|4242424242/);
    expect(s).toContain('[email]');
    expect(s).toContain('[secret]');
  });
  it('admin list comes from ADMIN_EMAILS', () => {
    process.env.ADMIN_EMAILS = 'owner@example.test, Other@Example.test';
    expect(isAdmin('other@example.test')).toBe(true);
    expect(isAdmin('someone@example.test')).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });
});
