import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="page narrow">
      <header className="page-head"><p className="eyebrow">Not found</p><h1 className="h3">We couldn’t find that page</h1>
        <p className="muted">It may have been deleted, or it belongs to a different restaurant than the one you’re viewing. If you belong to more than one restaurant, switch with the restaurant name at the top of the sidebar.</p></header>
      <p><Link className="btn" href="/">Go to the overview</Link></p>
    </div>
  );
}
