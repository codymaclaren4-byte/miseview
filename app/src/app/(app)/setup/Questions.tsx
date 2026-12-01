'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { answerIngredient, reopenQuestion, suggestPlacements, type Suggestion } from './actions';
import { UNIT_LABELS, type RecipeUnit } from '@/core/costing';

export type Question = { id: string; name: string; category: string; dimension: 'mass' | 'volume' | 'count'; lastBought: string | null; supplier: string | null };
type Recipe = { id: string; name: string };
type Loc = { id: string; name: string };

const UNITS: Record<Question['dimension'], RecipeUnit[]> = {
  mass: ['lb', 'oz', 'kg', 'g'], volume: ['gal', 'qt', 'pt', 'l', 'fl oz', 'cup', 'ml'], count: ['ea', 'dozen'],
};
const WHERE_LABEL: Record<Suggestion['where'], string> = {
  recipe: 'Used in a recipe', ongoing: 'Used up over time', not_food: 'Not food', resold: 'Sold as is', unsure: 'Not sure',
};

export function Questions({ questions, recipes, locations, aiEnabled }: { questions: Question[]; recipes: Recipe[]; locations: Loc[]; aiEnabled: boolean }) {
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>({});
  const [aiError, setAiError] = useState<string | null>(null);
  const [asking, startAsk] = useTransition();
  const ask = () => startAsk(async () => {
    setAiError(null);
    const r = await suggestPlacements();
    if (!r.ok) { setAiError(r.error); return; }
    setSuggestions(Object.fromEntries(r.suggestions.map((s) => [s.ingredientId, s])));
    if (!r.suggestions.length) setAiError('No suggestions this time. Choose where each item goes below.');
  });

  return (
    <section aria-labelledby="q-h" className="questions">
      <div className="section-row">
        <h2 id="q-h" className="h4">Bought, but not in any recipe ({questions.length})</h2>
        {aiEnabled && questions.length > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={ask} disabled={asking}>{asking ? 'Thinking…' : 'Suggest with AI'}</button>}
      </div>
      <p className="muted small">Tell MiseView where each item goes so your costs are complete. AI suggestions are just suggestions: you choose, and you enter the amounts.</p>
      {aiError && <p className="form-status err">{aiError}</p>}
      <ul className="match-list">
        {questions.map((q) => <QuestionRow key={q.id} q={q} recipes={recipes} locations={locations} suggestion={suggestions[q.id]} />)}
      </ul>
    </section>
  );
}

function QuestionRow({ q, recipes, locations, suggestion }: { q: Question; recipes: Recipe[]; locations: Loc[]; suggestion?: Suggestion }) {
  const [locationId, setLocationId] = useState(locations.length === 1 ? locations[0].id : '');
  const [mode, setMode] = useState<'none' | 'recipe' | 'ongoing'>('none');
  const [recipeId, setRecipeId] = useState('');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState<RecipeUnit>(UNITS[q.dimension][0]);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const suggestedRecipe = suggestion?.recipe ? recipes.find((r) => r.name === suggestion.recipe) : undefined;

  const answer = (a: 'not_food' | 'resold' | 'ignore', label: string) => start(async () => {
    const r = await answerIngredient(q.id, { answer: a });
    if (!r.ok) setError(r.error); else setDone(label);
  });
  const saveOngoing = () => start(async () => {
    setError(null);
    const r = await answerIngredient(q.id, { answer: 'ongoing', quantity: qty, unit, location_id: locationId });
    if (!r.ok) setError(r.error); else setDone(`Used up over time: ${qty} ${unit} per week`);
  });

  const undo = () => start(async () => { const r = await reopenQuestion(q.id); if (!r.ok) setError(r.error); else setDone(null); });
  if (done) return (
    <li className="match-item done"><strong>{q.name}</strong> <span className="muted">→ {done}</span>
      {' '}<button type="button" className="link-btn" disabled={pending} onClick={undo}>Undo</button>
      {error && <p className="form-status err" role="alert">{error}</p>}
    </li>
  );
  return (
    <li className="match-item">
      <div className="match-head">
        <div>
          <strong>{q.name}</strong>
          <div className="muted small">{q.supplier ? `${q.supplier} · ` : ''}{q.lastBought ? `last bought ${q.lastBought}` : 'not bought yet'}</div>
          {suggestion && suggestion.where !== 'unsure' && (
            <div className="small ai-hint">Suggested: <strong>{WHERE_LABEL[suggestion.where]}</strong>{suggestedRecipe ? ` (${suggestedRecipe.name})` : ''}. {suggestion.reason}</div>
          )}
        </div>
      </div>
      <div className="choice-row">
        <button type="button" className={`btn btn-sm ${mode === 'recipe' ? '' : 'btn-ghost'}`} onClick={() => { setMode('recipe'); if (suggestedRecipe) setRecipeId(suggestedRecipe.id); }}>In a recipe</button>
        <button type="button" className={`btn btn-sm ${mode === 'ongoing' ? '' : 'btn-ghost'}`} onClick={() => setMode('ongoing')}>Used up over time</button>
        <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => answer('not_food', 'Not food')}>Not food</button>
        <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => answer('resold', 'Sold as is')}>Sold as is</button>
        <button type="button" className="link-btn" disabled={pending} onClick={() => answer('ignore', 'Skipped')}>Skip</button>
      </div>
      {mode === 'recipe' && (
        <div className="inline-edit wrap">
          <select aria-label="Recipe" value={recipeId} onChange={(e) => setRecipeId(e.target.value)}>
            <option value="">Choose a recipe…</option>
            {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          {recipeId ? <Link className="btn btn-sm" href={`/recipes/${recipeId}?add=${q.id}`}>Open recipe to add the amount</Link> : <Link className="link-btn" href="/recipes/new">or create a new recipe</Link>}
        </div>
      )}
      {mode === 'ongoing' && (
        <div className="inline-edit wrap">
          <span>About</span>
          <input aria-label="Amount per week" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="e.g. 2" />
          <select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as RecipeUnit)}>{UNITS[q.dimension].map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select>
          <span>per week</span>
          {locations.length > 1 && (
            <select aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">At which location?</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
          <button type="button" className="btn btn-sm" disabled={pending || !qty || !locationId} onClick={saveOngoing}>Save</button>
        </div>
      )}
      {error && <p className="form-status err" role="alert">{error}</p>}
    </li>
  );
}

export type AnsweredItem = { id: string; name: string; answerText: string };

export function AnsweredList({ items }: { items: AnsweredItem[] }) {
  if (!items.length) return null;
  return (
    <details className="table-toggle">
      <summary>{items.length} item{items.length === 1 ? '' : 's'} already answered (not food, sold as is, skipped)</summary>
      <ul className="plain-list">{items.map((i) => <AnsweredRow key={i.id} item={i} />)}</ul>
    </details>
  );
}

function AnsweredRow({ item }: { item: AnsweredItem }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li className="small">{item.name} <span className="muted">· {item.answerText}</span>{' '}
      <button type="button" className="link-btn" disabled={pending} onClick={() => start(async () => { const r = await reopenQuestion(item.id); setError(r.ok ? null : r.error); })}>Ask again</button>
      {error && <span className="err-msg"> {error}</span>}
    </li>
  );
}
