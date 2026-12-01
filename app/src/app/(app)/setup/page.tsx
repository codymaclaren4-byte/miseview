import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { loadCosting, today } from '@/lib/costing/context';
import { costRecipe, toIngredientBase, type RecipeCost } from '@/core/costing';
import { formatDate, formatMoney, formatQty } from '@/core/format';
import { parseAmount } from '@/core/decimal';
import type { Dimension } from '@/core/units';
import { Questions, type Question } from './Questions';
import { OngoingList, type OngoingRow } from './OngoingList';

export const metadata: Metadata = { title: 'Setup assistant' };

export default async function SetupPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const isManager = ws.org.role === 'owner' || ws.org.role === 'manager';
  const [{ data: ings }, { data: used }, { data: answers }, { data: ongoing }, { data: recipes }, { data: menu }, costing,
    { count: unmatchedPurchases }, { count: drafts }, unmatchedSales] = await Promise.all([
    supabase.from('ingredients').select('id, name, category, dimension, archived').eq('org_id', ws.org.id),
    supabase.from('recipe_lines').select('ingredient_id').eq('org_id', ws.org.id).not('ingredient_id', 'is', null),
    supabase.from('ingredient_answers').select('ingredient_id, answer').eq('org_id', ws.org.id),
    supabase.from('ongoing_usage').select('id, ingredient_id, quantity, unit, active').eq('org_id', ws.org.id).order('created_at'),
    supabase.from('recipes').select('id, name, status').eq('org_id', ws.org.id).order('name'),
    supabase.from('menu_items').select('id, recipe_id, active').eq('org_id', ws.org.id),
    loadCosting(supabase, ws.org.id, today()),
    supabase.from('invoice_lines').select('id, invoices!inner(status)', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('kind', 'product').neq('category', 'equipment').is('ingredient_id', null).in('invoices.status', ['needs_review', 'approved']),
    supabase.from('recipes').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('status', 'draft'),
    isManager ? supabase.from('sales_lines').select('item_key').eq('org_id', ws.org.id).is('menu_item_id', null).limit(5000) : Promise.resolve({ data: [] as { item_key: string }[] }),
  ]);

  const usedSet = new Set((used ?? []).map((u) => u.ingredient_id));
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
    return { id: o.id, name: ing?.name ?? 'Unknown', quantity: formatQty(o.quantity).replace(/,/g, ''), unit: o.unit, costText, active: o.active };
  });

  const steps = [
    { done: (unmatchedPurchases ?? 0) === 0, text: 'Match purchased items to ingredients', detail: `${unmatchedPurchases ?? 0} to match`, href: '/ingredients/match' },
    { done: (drafts ?? 0) === 0, text: 'Check imported recipe drafts', detail: `${drafts ?? 0} draft${drafts === 1 ? '' : 's'}`, href: '/recipes' },
    { done: questions.length === 0, text: 'Tell MiseView where purchased items go', detail: `${questions.length} questions`, href: '#q-h' },
    { done: incompleteRecipes === 0, text: 'Complete recipe costs', detail: `${incompleteRecipes} recipe${incompleteRecipes === 1 ? '' : 's'} missing prices or amounts`, href: '/recipes' },
    { done: menuNoRecipe === 0, text: 'Link menu items to recipes', detail: `${menuNoRecipe} without a recipe`, href: '/menu' },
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
      {questions.length > 0 && <Questions questions={questions} recipes={(recipes ?? []).map((r) => ({ id: r.id, name: r.name }))} aiEnabled={!!process.env.ANTHROPIC_API_KEY} />}
      <section aria-labelledby="og-h">
        <h2 id="og-h" className="h4">Used up over time (per week)</h2>
        <p className="muted small">Counted in the weekly P&amp;L’s theoretical cost, at that week’s price.</p>
        <OngoingList rows={ongoingRows} />
      </section>
    </div>
  );
}
