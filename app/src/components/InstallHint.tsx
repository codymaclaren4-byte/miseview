'use client';

import { useState, useSyncExternalStore } from 'react';

// On an iPhone or iPad, when MiseView isn't installed yet: how to put it on the home screen (it then opens full screen
// with its own icon). Hidden once dismissed (remembered on this device only), and never shown elsewhere.
const KEY = 'mv-install-hint-dismissed';

export function shouldShow(): boolean {
  try {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const installed = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
    return ios && !installed && localStorage.getItem(KEY) !== '1';
  } catch { return false; }
}
const noop = () => () => {};

export function InstallHint() {
  const show = useSyncExternalStore(noop, shouldShow, () => false);
  const [hidden, setHidden] = useState(false);
  if (!show || hidden) return null;
  return (
    <aside className="notice install-hint" aria-label="Add MiseView to your home screen">
      <span><strong>Use MiseView like an app:</strong> tap the Share button <span aria-hidden="true">(□↑)</span>, then
        “Add to Home Screen”. It opens full screen from its own icon, and invoice photos go straight from your camera.</span>
      <button type="button" className="link-btn" onClick={() => { try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ } setHidden(true); }}>Dismiss</button>
    </aside>
  );
}
