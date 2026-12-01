'use client';

import { useState, useTransition } from 'react';
import { deleteSalesImport, mapSalesItem, setSalesItemCategory } from './actions';

export function ItemMapper({ itemKey, menu }: { itemKey: string; menu: { id: string; name: string }[] }) {
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = value === '__alcohol' || value === '__not_sales'
      ? await setSalesItemCategory(itemKey, value === '__alcohol' ? 'alcohol' : 'not_sales')
      : await mapSalesItem(itemKey, value);
    setMsg(r.ok ? null : r.error);
  });
  return (
    <span className="inline-edit">
      <select aria-label="Menu item" value={value} onChange={(e) => setValue(e.target.value)} disabled={pending}>
        <option value="">Choose…</option>
        {menu.length > 0 && <optgroup label="Menu items">{menu.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>}
        <optgroup label="Not a menu dish">
          <option value="__alcohol">Bar drink (not food sales)</option>
          <option value="__not_sales">Not food sales (gift card, merchandise, tip, fee)</option>
        </optgroup>
      </select>
      <button type="button" className="btn btn-sm" disabled={pending || !value} onClick={save}>Save</button>
      {msg && <span className="err-msg">{msg}</span>}
    </span>
  );
}

export function UnmarkItem({ itemKey }: { itemKey: string }) {
  const [pending, start] = useTransition();
  return <button type="button" className="link-btn" disabled={pending} onClick={() => start(async () => { await setSalesItemCategory(itemKey, null); })}>Undo</button>;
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
