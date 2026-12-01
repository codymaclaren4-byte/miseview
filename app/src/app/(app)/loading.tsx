// Shown instantly when a tab is clicked, while the next page's data loads (the sidebar stays put).
export default function Loading() {
  return (
    <div className="page wide" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <header className="page-head">
        <span className="skel" style={{ width: 90, height: 12 }} />
        <span className="skel" style={{ width: 'min(320px, 70%)', height: 34, marginTop: 6 }} />
        <span className="skel" style={{ width: 'min(520px, 90%)', height: 14, marginTop: 4 }} />
      </header>
      <div className="skel-card">
        <span className="skel" style={{ width: '40%', height: 16 }} />
        <span className="skel" style={{ width: '100%', height: 12 }} />
        <span className="skel" style={{ width: '92%', height: 12 }} />
        <span className="skel" style={{ width: '96%', height: 12 }} />
      </div>
    </div>
  );
}
