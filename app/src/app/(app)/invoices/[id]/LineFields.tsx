'use client';

import { CATEGORIES, type CategoryId } from '@/core/categories';

export type LineDraft = {
  kind: 'product' | 'fee' | 'credit' | 'tax' | 'other'; description: string; quantity: string; quantity_unit: string;
  unit_price: string; line_total: string; pack_count: string; pack_size: string; pack_unit: string;
  catch_weight: boolean; category: CategoryId | ''; // '' = not chosen yet (required for products and credits)
};

// No default category: a hand-added line must be categorised on purpose, otherwise food could silently
// land in "Other (not food)" and drop out of food cost.
export const EMPTY_LINE: LineDraft = {
  kind: 'product', description: '', quantity: '', quantity_unit: '', unit_price: '', line_total: '',
  pack_count: '', pack_size: '', pack_unit: '', catch_weight: false, category: '',
};

export const KIND_LABEL = { product: 'Product', fee: 'Fee / delivery', credit: 'Credit / return', tax: 'Tax', other: 'Other charge' } as const;

export function LineFields({ v, onChange }: { v: LineDraft; onChange: (v: LineDraft) => void }) {
  const set = (k: keyof LineDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    onChange({ ...v, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });
  const isProduct = v.kind === 'product' || v.kind === 'credit';
  return (
    <div className="edit-grid lines">
      <label className="f wide"><span>Description</span><input value={v.description} onChange={set('description')} maxLength={300} /></label>
      <label className="f"><span>Type</span>
        <select value={v.kind} onChange={set('kind')}>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      {isProduct && (
        <label className="f"><span>Category</span>
          <select value={v.category} onChange={set('category')} required>
            {v.category === '' && <option value="" disabled>Choose a category…</option>}
            {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      )}
      <label className="f"><span>Quantity</span><input inputMode="decimal" value={v.quantity} onChange={set('quantity')} /></label>
      <label className="f"><span>Billed per</span><input value={v.quantity_unit} onChange={set('quantity_unit')} maxLength={30} placeholder="CS, LB, EA" /></label>
      <label className="f"><span>Price</span><input inputMode="decimal" value={v.unit_price} onChange={set('unit_price')} /></label>
      <label className="f"><span>Line total</span><input inputMode="decimal" value={v.line_total} onChange={set('line_total')} /></label>
      {isProduct && <>
        <label className="f"><span>Pack count</span><input inputMode="decimal" value={v.pack_count} onChange={set('pack_count')} placeholder="e.g. 4" /></label>
        <label className="f"><span>Pack size</span><input inputMode="decimal" value={v.pack_size} onChange={set('pack_size')} placeholder="e.g. 1" /></label>
        <label className="f"><span>Pack unit</span><input value={v.pack_unit} onChange={set('pack_unit')} maxLength={12} placeholder="GAL, LB, OZ, EA" /></label>
        <label className="check"><input type="checkbox" checked={v.catch_weight} onChange={set('catch_weight')} /> Billed by actual weight</label>
      </>}
    </div>
  );
}
