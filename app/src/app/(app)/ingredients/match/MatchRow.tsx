'use client';

import { useState, useTransition } from 'react';
import { createAndLink, linkPurchases } from '../actions';
import { IngredientFields, type IngredientDraft } from '../IngredientFields';
import type { CategoryId } from '@/core/categories';

export type MatchGroup = {
  key: string; description: string; supplier: string; lineIds: string[]; lastDate: string | null; lastPrice: string | null;
  packText: string | null; unitCostText: string | null; packUnclear: boolean;
  suggestedName: string; suggestedDimension: 'mass' | 'volume' | 'count'; suggestedCategory: string;
  suggestions: { id: string; name: string; score: number }[];
};

export function MatchRow({ group, ingredients }: { group: MatchGroup; ingredients: { id: string; name: string }[] }) {
  const [mode, setMode] = useState<'pick' | 'new'>(group.suggestions.length ? 'pick' : 'new');
  const [picked, setPicked] = useState(group.suggestions[0]?.id ?? '');
  const [draft, setDraft] = useState<IngredientDraft>({
    name: group.suggestedName, category: group.suggestedCategory as CategoryId, dimension: group.suggestedDimension,
    density: '', yield_pct: '100', not_food: ['packaging', 'supplies'].includes(group.suggestedCategory), notes: '',
  });
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (done) return <li className="match-item done"><strong>{group.description}</strong> <span className="muted">→ {done}</span></li>;

  const link = () => start(async () => {
    setError(null);
    if (mode === 'pick') {
      if (!picked) { setError('Choose an ingredient.'); return; }
      const r = await linkPurchases(group.lineIds, picked);
      if (!r.ok) setError(r.error); else setDone(ingredients.find((i) => i.id === picked)?.name ?? 'linked');
    } else {
      const r = await createAndLink(group.lineIds, draft);
      if (!r.ok) setError(r.error); else setDone(`${draft.name} (new)`);
    }
  });

  return (
    <li className="match-item">
      <div className="match-head">
        <div>
          <strong>{group.description}</strong>
          <div className="muted small">{group.supplier}{group.packText ? ` · ${group.packText}` : ''}{group.lastPrice ? ` · ${group.lastPrice}` : ''}{group.lastDate ? ` · ${group.lastDate}` : ''} · bought {group.lineIds.length}×</div>
          {group.unitCostText && <div className="small">Unit cost: <span className="tnum">{group.unitCostText}</span></div>}
          {group.packUnclear && <div className="small warn-text">Pack size unclear on the invoice: the price can’t be used until it’s fixed on the invoice.</div>}
        </div>
        <div className="seg" role="tablist" aria-label="Match type">
          <button type="button" role="tab" aria-selected={mode === 'pick'} className={mode === 'pick' ? 'on' : ''} onClick={() => setMode('pick')} disabled={!ingredients.length}>Existing ingredient</button>
          <button type="button" role="tab" aria-selected={mode === 'new'} className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>New ingredient</button>
        </div>
      </div>
      {mode === 'pick' ? (
        <label className="f">
          <span>Ingredient</span>
          <select value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Choose…</option>
            {group.suggestions.length > 0 && <optgroup label="Suggested">{group.suggestions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>}
            <optgroup label="All ingredients">{ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup>
          </select>
        </label>
      ) : (
        <IngredientFields v={draft} onChange={setDraft} compact />
      )}
      {error && <p className="form-status err" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="btn btn-sm" onClick={link} disabled={pending}>{pending ? 'Linking…' : mode === 'pick' ? 'Link' : 'Create and link'}</button></div>
    </li>
  );
}
