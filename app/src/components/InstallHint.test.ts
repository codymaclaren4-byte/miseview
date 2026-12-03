import { afterEach, describe, expect, it, vi } from 'vitest';
import { shouldShow } from './InstallHint';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_MODE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
function setup({ ua, touch = 5, standalone = false, displayStandalone = false, dismissed = false }: { ua: string; touch?: number; standalone?: boolean; displayStandalone?: boolean; dismissed?: boolean }) {
  vi.stubGlobal('navigator', { userAgent: ua, maxTouchPoints: touch, standalone });
  vi.stubGlobal('matchMedia', () => ({ matches: displayStandalone }));
  vi.stubGlobal('localStorage', { getItem: () => (dismissed ? '1' : null) });
}
afterEach(() => vi.unstubAllGlobals());

describe('add-to-home-screen tip', () => {
  it('shows on iPhone and iPad (incl. iPad desktop mode) when not installed', () => {
    setup({ ua: IPHONE }); expect(shouldShow()).toBe(true);
    setup({ ua: IPAD_DESKTOP_MODE, touch: 5 }); expect(shouldShow()).toBe(true);
  });
  it('hidden once installed, once dismissed, and on computers', () => {
    setup({ ua: IPHONE, standalone: true }); expect(shouldShow()).toBe(false);
    setup({ ua: IPHONE, displayStandalone: true }); expect(shouldShow()).toBe(false);
    setup({ ua: IPHONE, dismissed: true }); expect(shouldShow()).toBe(false);
    setup({ ua: IPAD_DESKTOP_MODE, touch: 0 }); expect(shouldShow()).toBe(false); // a real Mac
    setup({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0' }); expect(shouldShow()).toBe(false);
  });
});
