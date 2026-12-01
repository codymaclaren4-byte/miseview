'use client';

import { CATEGORIES } from '@/core/categories';
import type { IngredientInputT } from './actions';

export type IngredientDraft = Required<Pick<IngredientInputT, 'name' | 'category' | 'dimension'>> & { density: string; yield_pct: string; not_food: boolean; notes: string };

export function IngredientFields({ v, onChange, compact = false }: { v: IngredientDraft; onChange: (v: IngredientDraft) => void; compact?: boolean }) {
  const set = <K extends keyof IngredientDraft>(k: K) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    onChange({ ...v, [k]: (e.target as HTMLInputElement).type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });
  return (
    <div className="edit-grid">
      <label className="f wide"><span>Name</span><input value={v.name} onChange={set('name')} maxLength={120} required /></label>
      <label className="f"><span>Category</span>
        <select value={v.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
      </label>
      <label className="f"><span>Measured by</span>
        <select value={v.dimension} onChange={set('dimension')}>
          <option value="mass">Weight (g, oz, lb…)</option>
          <option value="volume">Volume (ml, fl oz, cup, gal…)</option>
          <option value="count">Count (each, dozen)</option>
        </select>
      </label>
      {!compact && <>
        <label className="f"><span>Usable yield %</span><input inputMode="decimal" value={v.yield_pct} onChange={set('yield_pct')} placeholder="100" />
          <small className="hint">After trimming/peeling. 100 if none.</small></label>
        <label className="f"><span>Density (g per ml)</span><input inputMode="decimal" value={v.density} onChange={set('density')} placeholder="optional" />
          <small className="hint">Only to convert weight ↔ volume, e.g. oil 0.92.</small></label>
        <label className="check"><input type="checkbox" checked={v.not_food} onChange={set('not_food')} /> Not food (gloves, cleaning, packaging)</label>
      </>}
    </div>
  );
}
