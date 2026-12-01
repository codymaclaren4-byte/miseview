import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAllData } from '@/lib/supabase/paging';
import { fetchAll } from '@/lib/supabase/paging';
import { loadCosting, today } from '@/lib/costing/context';
import { costRecipe, toIngredientBase, type RecipeCost } from '@/core/costing';
import { formatDate, formatMoney, formatQty } from '@/core/format';
import { parseAmount } from '@/core/decimal';
import type { Dimension } from '@/core/units';
import { AnsweredList, Questions, type AnsweredItem, type Question } from './Questions';
import { OngoingList, type OngoingRow } from './OngoingList';

export const metadata: Metadata = { title: 'Setup assistant' };

export default async function SetupPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const isManager = ws.org.role === 'owner' || ws.org.role === 'manager';
  const [{ data: ings }, { data: used }, { data: answers }, { data: ongoing }, { data: recipes }, { data: menu }, costing,
    { count: unmatchedPurchases }, { count: drafts }, unmatchedSales] = await Promise.all([
    fetchAllData((a, b) => supabase.from('ingredients').select('id, name, category, dimension, archived').eq('org_id', ws.org.id).order('id').range(a, b)),
    fetchAllData((a, b) => supabase.from('recipe_lines').select('id, ingredient_id, sub_recipe_id').eq('org_id', ws.org.id).order('id').range(a, b)),
    fetchAllData((a, b) => supabase.from('ingredient_answers').select('ingredient_id, answer').eq('org_id', ws.org.id).order('ingredient_id').range(a, b)),
    fetchAllData((a, b) => supabase.from('ongoing_usage').select('id, ingredient_id, quantity, unit, active, location_id, equipment(name)').eq('org_id', ws.org.id).order('created_at').order('id').range(a, b)),
    fetchAllData((a, b) => supabase.from('recipes').select('id, name, status, is_prep, covers_qty, covers_unit, covers_note').eq('org_id', ws.org.id).eq('is_plate', false).order('name').order('id').range(a, b)),
    fetchAllData((a, b) => supabase.from('menu_items').select('id, recipe_id, active').eq('org_id', ws.org.id).order('id').range(a, b)),
    loadCosting(supabase, ws.org.id, today()),
    supabase.from('invoice_lines').select('id, invoices!inner(status)', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('kind', 'product').neq('category', 'equipment').is('ingredient_id', null).in('invoices.status', ['needs_review', 'approved']),
    supabase.from('recipes').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('status', 'draft'),
    isManager ? fetchAll((a, b) => supabase.rpc('sales_by_item', { p_org: ws.org.id, p_from: null as unknown as string, p_to: null as unknown as string, p_unmatched_only: true }).range(a, b)).then((data) => ({ data })) : Promise.resolve({ data: [] as { item_key: string }[] }),
  ]);
  const [{ data: addons }, { data: locations }, { data: fryerOils }] = await Promise.all([
    supabase.from('ingredient_addons').select('addon_recipe_id').eq('org_id', ws.org.id),
    supabase.from('locations').select('id, name').eq('org_id', ws.org.id).order('name'),
    supabase.from('equipment').select('oil_ingredient_id').eq('org_id', ws.org.id).not('oil_ingredient_id', 'is', null),
  ]);
  const locName = new Map((locations ?? []).map((l) => [l.id, l.name]));
  const ANSWER_TEXT: Record<string, string> = { not_food: 'not food', resold: 'sold as is', ignore: 'skipped' };
  const ingName = new Map((ings ?? []).map((i) => [i.id, i.name]));
  const answeredItems: AnsweredItem[] = (answers ?? []).filter((a) => a.answer !== 'ongoing' && ingName.has(a.ingredient_id))
    .map((a) => ({ id: a.ingredient_id, name: ingName.get(a.ingredient_id)!, answerText: ANSWER_TEXT[a.answer] ?? a.answer }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Used in a recipe, or the oil in a fryer (costed per fried order on the Equipment page).
  const usedSet = new Set([...(used ?? []).map((u) => u.ingredient_id), ...(fryerOils ?? []).map((e) => e.oil_ingredient_id)].filter(Boolean));
  // Prep recipes (sauces, marinades, breading) not used anywhere yet: ask where they go.
  const placed = new Set<string>([...(used ?? []).map((u) => u.sub_recipe_id).filter((x): x is string => !!x), ...(addons ?? []).map((a) => a.addon_recipe_id)]);
  const unplacedPreps = (recipes ?? []).filter((r) => r.is_prep && r.status === 'active' && !placed.has(r.id));
  const answered = new Set((answers ?? []).map((a) => a.ingredient_id));
  const ongoingSet = new Set((ongoing ?? []).map((o) => o.ingredient_id));
  const questions: Question[] = (ings ?? [])
    .filter((i) => !i.archived && !usedSet.has(i.id) && !answered.has(i.id) && !ongoingSet.has(i.id) && costing.priceInfo.has(i.id))
    .map((i) => {
      const p = costing.priceInfo.get(i.id);
      return { id: i.id, name: i.name, category: i.category, dimension: i.dimension as Dimension, lastBought: p?.invoiceDate ? formatDate(p.invoiceDate) : null, supplier: p?.supplier ?? null };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const memo = new Map<string, RecipeCost>();
  const incompleteRecipes = (recipes ?? []).filter((r) => r.status === 'active' && !costRecipe(r.id, costing.ctx, [], memo).complete).length;
  const menuNoRecipe = (menu ?? []).filter((m) => m.active && !m.recipe_id).length;
  const unmatchedSalesItems = new Set((unmatchedSales.data ?? []).map((s) => s.item_key)).size;

  const ongoingRows: OngoingRow[] = (ongoing ?? []).map((o) => {
    const ing = costing.ctx.ingredients.get(o.ingredient_id);
    const price = costing.ctx.prices.get(o.ingredient_id);
    const qty = parseAmount(o.quantity);
    let costText = 'no price yet';
    if (ing && price && qty) {
      const b = toIngredientBase(qty, o.unit, ing);
      costText = b.ok ? `${formatMoney(b.value.times(price).dividedBy(ing.yieldPct.dividedBy(100)))} per week at today’s price` : 'unit doesn’t match how it’s measured';
    }
    return { id: o.id, name: ing?.name ?? 'Unknown', quantity: formatQty(o.quantity).replace(/,/g, ''), unit: o.unit, costText, active: o.active,
      equipment: o.equipment?.name ?? null,
      // With several locations, usage without one isn't counted in any location's P&L.
      location: o.location_id ? (locName.get(o.location_id) ?? null) : ((locations ?? []).length > 1 ? 'no location set, so not counted: remove it and add it again' : null) };
  });

  const steps = [
    { done: (unmatchedPurchases ?? 0) === 0, text: 'Match purchased items to ingredients', detail: `${unmatchedPurchases ?? 0} to match`, href: '/ingredients/match' },
    { done: (drafts ?? 0) === 0, text: 'Check imported recipe drafts', detail: `${drafts ?? 0} draft${drafts === 1 ? '' : 's'}`, href: '/recipes' },
    { done: questions.length === 0, text: 'Tell MiseView where purchased items go', detail: `${questions.length} question${questions.length === 1 ? "" : "s"}`, href: '#q-h' },
    { done: incompleteRecipes === 0, text: 'Complete recipe costs', detail: `${incompleteRecipes} recipe${incompleteRecipes === 1 ? '' : 's'} missing prices or amounts`, href: '/recipes' },
    { done: unplacedPreps.length === 0, text: 'Tell MiseView where prep recipes go (sauces, marinades, breading)', detail: `${unplacedPreps.length} not used anywhere`, href: '#prep-h' },
    { done: menuNoRecipe === 0, text: 'Add what goes into each menu item', detail: `${menuNoRecipe} with nothing added`, href: '/menu' },
    ...(isManager ? [{ done: unmatchedSalesItems === 0, text: 'Match sold items to the menu', detail: `${unmatchedSalesItems} not matched`, href: '/sales' }] : []),
  ];

  return (
    <div className="page wide">
      <header className="page-head">
        <p className="eyebrow">Setup</p>
        <h1 className="h3">Setup assistant</h1>
        <p className="muted">Everything MiseView needs for complete, accurate costs. Work down the list; nothing here is estimated for you.</p>
      </header>
      <section className="empty-panel">
        <ol className="steps">
          {steps.map((s) => (
            <li key={s.text} className={s.done ? 'done' : ''}><strong><Link className="inline-link" href={s.href}>{s.text}</Link></strong><span>{s.done ? 'Done' : s.detail}</span></li>
          ))}
        </ol>
      </section>
      {unplacedPreps.length > 0 && (
        <section aria-labelledby="prep-h">
          <h2 id="prep-h" className="h4">Where do these prep recipes go?</h2>
          <p className="muted small">Each one isn’t used anywhere yet, so its cost isn’t counted. Sauces are usually a part of menu items; marinades, brines and breading are attached to the ingredient they’re used on.</p>
          <ul className="match-list">
            {unplacedPreps.map((r) => (
              <li key={r.id} className="match-item">
                <div>
                  <strong>{r.name}</strong>
                  {r.covers_note && <span className="addon-note">The recipe says it’s enough for {r.covers_qty !== null ? `${formatQty(r.covers_qty)} ${r.covers_unit} ` : ''}{r.covers_note}.</span>}
                </div>
                <div className="form-actions">
                  <Link className="btn btn-sm btn-ghost" href={`/recipes/${r.id}#attach-h`}>Used on an ingredient (marinade, breading)</Link>
                  <Link className="btn btn-sm btn-ghost" href="/menu">Part of menu items</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {questions.length > 0 && <Questions questions={questions} recipes={(recipes ?? []).map((r) => ({ id: r.id, name: r.name }))} locations={locations ?? []} aiEnabled={!!process.env.ANTHROPIC_API_KEY} />}
      <AnsweredList items={answeredItems} />
      <section aria-labelledby="og-h">
        <h2 id="og-h" className="h4">Used up over time (per week)</h2>
        <p className="muted small">Counted in the weekly P&amp;L’s theoretical cost, at that week’s price.</p>
        <OngoingList rows={ongoingRows} />
      </section>
    </div>
  );
}
