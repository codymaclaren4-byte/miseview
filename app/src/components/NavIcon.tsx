// Small line icons for the sidebar (24×24, stroke = currentColor). Decorative: the label carries the meaning.
const PATHS: Record<string, string> = {
  '/': 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  '/invoices': 'M6 2h9l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM14 2v6h6M8.5 13h7M8.5 17h5',
  '/spending': 'M3 3v18h18M7 15l4-4 3 3 6-7',
  '/credits': 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  '/ingredients': 'M12 21c-4.4 0-8-3.1-8-7 0-4.5 4.2-8.6 8-11 3.8 2.4 8 6.5 8 11 0 3.9-3.6 7-8 7zM12 21V9',
  '/recipes': 'M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5zM4 19.5A1.5 1.5 0 0 0 5.5 21H20M8 7.5h8M8 11h6',
  '/menu': 'M3 11h18M5 11a7 7 0 0 1 14 0M12 4V3M4 15h16l-1.5 4h-13z',
  '/equipment': 'M5 7h14v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM3 7h18M9 3c0 1.5 1 1.5 1 3M14 3c0 1.5 1 1.5 1 3',
  '/sales': 'M4 4h2l2.4 11.2a1 1 0 0 0 1 .8h8.2a1 1 0 0 0 1-.8L20 8H7M10 20.5a.5.5 0 1 1 0-1 .5.5 0 0 1 0 1zM17 20.5a.5.5 0 1 1 0-1 .5.5 0 0 1 0 1z',
  '/events': 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14H4zM4 10h16M8 2v4M16 2v4M8 14h3M8 17h6',
  '/pnl': 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  '/advisor': 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  '/setup': 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
  '/locations': 'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  '/billing': 'M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20M6 15h4',
  '/account': 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM9 12l2 2 4-4',
  '/team': 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
};

export function NavIcon({ href }: { href: string }) {
  const d = PATHS[href];
  if (!d) return null;
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
