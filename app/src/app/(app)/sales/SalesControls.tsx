'use client';

import { useState, useTransition } from 'react';
import { deleteSalesImport, mapSalesItem } from './actions';

export function ItemMapper({ itemKey, menu }: { itemKey: string; menu: { id: string; name: string }[] }) {
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!menu.length) return <span className="muted small">Add menu items first</span>;
  return (
    <span className="inline-edit">
      <select aria-label="Menu item" value={value} onChange={(e) => setValue(e.target.value)} disabled={pending}>
        <option value="">Choose…</option>
        {menu.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <button type="button" className="btn btn-sm" disabled={pending || !value}
        onClick={() => start(async () => { const r = await mapSalesItem(itemKey, value); setMsg(r.ok ? null : r.error); })}>Match</button>
      {msg && <span className="err-msg">{msg}</span>}
    </span>
  );
}

export function DeleteImport({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="link-btn danger" disabled={pending}
      onClick={() => { if (confirm('Delete this sales import? Weeks already frozen in the P&L keep their numbers until you recalculate them.')) start(async () => { await deleteSalesImport(id); }); }}>
      {pending ? 'Deleting…' : 'Delete'}
    </button>
  );
}
