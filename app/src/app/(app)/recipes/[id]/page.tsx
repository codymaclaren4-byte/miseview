import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { loadCosting, today } from '@/lib/costing/context';
import { costRecipe, ISSUE_TEXT, type YieldUnit } from '@/core/costing';
import { formatDate, formatMoney, formatQty, formatUnitMoney } from '@/core/format';
import { RecipeEditor, type EditorInitial } from '../RecipeEditor';
import { bestMatches } from '@/core/matching';
import { editorLists } from '../editor-data';

export const metadata: Metadata = { title: 'Recipe' };

export default async function RecipePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const add = (await searchParams).add;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const { data: recipe } = await supabase.from('recipes').select('*').eq('id', id).maybeSingle();
  if (!recipe) notFound();
  const [{ data: lines }, lists, costing, { data: usedBy }, { data: inMenu }] = await Promise.all([
    supabase.from('recipe_lines').select('*').eq('recipe_id', id).order('position'),
    editorLists(supabase, ws.org.id),
    loadCosting(supabase, ws.org.id, today()),
    supabase.from('recipe_lines').select('recipe_id, recipes!recipe_lines_recipe_id_fkey(name)').eq('sub_recipe_id', id),
    supabase.from('menu_items').select('id, name, price').eq('recipe_id', id),
  ]);
  const cost = costRecipe(id, costing.ctx);
  const costByLine = new Map(cost.lines.map((l) => [l.lineId, l]));
  const fmt = formatUnitMoney;

  const ingList = lists.ingredients.map((i) => ({ id: i.id, name: i.name }));
  const suggestFor = (text: string) => { const m = bestMatches(text, ingList, 1, 0.5)[0]; return m ? { ref: `i:${m.ingredient.id}`, name: m.ingredient.name } : undefined; };
  const initial: EditorInitial = {
    name: recipe.name, is_prep: recipe.is_prep, yield_qty: formatQty(recipe.yield_qty).replace(/,/g, ''), yield_unit: recipe.yield_unit as YieldUnit,
    category: recipe.category ?? '', notes: recipe.notes ?? '', status: recipe.status as 'draft' | 'active',
    lines: (lines ?? []).map((l) => ({
      ref: l.ingredient_id ? `i:${l.ingredient_id}` : l.sub_recipe_id ? `r:${l.sub_recipe_id}` : '',
      quantity: l.quantity === null ? '' : formatQty(l.quantity).replace(/,/g, ''), unit: (l.unit ?? '') as YieldUnit | '', note: l.note ?? '', raw_text: l.raw_text ?? '',
      suggest: !l.ingredient_id && !l.sub_recipe_id && l.raw_text ? suggestFor(l.raw_text) : undefined,
    })),
  };
  // From the setup assistant: open with a new line for this ingredient, ready for the amount.
  if (add && /^[0-9a-f-]{36}$/.test(add) && lists.ingredients.some((i) => i.id === add) && !initial.lines.some((l) => l.ref === `i:${add}`)) {
    initial.lines.push({ ref: `i:${add}`, quantity: '', unit: '', note: '', raw_text: '' });
  }
  const name = (l: NonNullable<typeof lines>[number]) => l.ingredient_id ? costing.ctx.ingredients.get(l.ingredient_id)?.name : l.sub_recipe_id ? costing.ctx.recipes.get(l.sub_recipe_id)?.name : l.raw_text;

  return (
    <div className="page wide">
      <p className="crumbs"><Link href="/recipes" className="inline-link">Recipes</Link></p>
      <header className="page-head row">
        <div>
          <p className="eyebrow">{recipe.is_prep ? 'Prep recipe' : 'Recipe'}{recipe.status === 'draft' ? ' · Draft (imported)' : ''}</p>
          <h1 className="h3">{recipe.name}</h1>
        </div>
      </header>

      <dl className="kpis">
        <div><dt>Total cost</dt><dd className="tnum">{formatMoney(cost.total)}{!cost.complete && '+'}</dd></div>
        <div><dt>Cost per {recipe.yield_unit === 'portion' ? 'portion' : recipe.yield_unit}</dt><dd className="tnum">{fmt(cost.perYieldUnit)}{!cost.complete && '+'}</dd></div>
        <div><dt>Makes</dt><dd className="tnum">{formatQty(recipe.yield_qty)} <small>{recipe.yield_unit === 'portion' ? 'portions' : recipe.yield_unit}</small></dd></div>
        <div><dt>On the menu as</dt><dd>{inMenu?.length ? inMenu.map((m) => m.name).join(', ') : <small>Not on the menu</small>}</dd></div>
      </dl>

      {cost.issues.length > 0 && (
        <ul className="issue-list" aria-label="Cost can't be fully calculated">
          {[...new Set(cost.issues.map(ISSUE_TEXT))].map((t) => <li key={t}>{t}</li>)}
        </ul>
      )}

      {(lines ?? []).length > 0 && (
        <section aria-labelledby="bd-h">
          <h2 id="bd-h" className="h4">Cost breakdown (prices as of today)</h2>
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th scope="col">Item</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Cost</th><th scope="col">Price from</th></tr></thead>
              <tbody>{(lines ?? []).map((l) => {
                const lc = costByLine.get(l.id);
                const pi = l.ingredient_id ? costing.priceInfo.get(l.ingredient_id) : undefined;
                return (
                  <tr key={l.id}>
                    <td>{l.ingredient_id ? <Link className="inline-link" href={`/ingredients/${l.ingredient_id}`}>{name(l)}</Link> : l.sub_recipe_id ? <Link className="inline-link" href={`/recipes/${l.sub_recipe_id}`}>{name(l)}</Link> : <span className="warn-text">{name(l) || '—'}</span>}{l.note && <span className="muted small"> · {l.note}</span>}</td>
                    <td className="num tnum">{l.quantity === null ? '—' : formatQty(l.quantity)} {l.unit ?? ''}</td>
                    <td className="num tnum cost-cell">{lc?.cost ? fmt(lc.cost) : <span className="warn-text">—</span>}</td>
                    <td className="muted small">{pi ? `${pi.supplier ?? 'Invoice'}, ${formatDate(pi.invoiceDate)}` : l.sub_recipe_id ? 'Prep recipe' : ''}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </section>
      )}

      <RecipeEditor id={id} initial={initial} ingredients={lists.ingredients} recipes={lists.recipes} canDelete={ws.org.role === 'owner' || ws.org.role === 'manager'} />

      {usedBy && usedBy.length > 0 && (
        <p className="muted small">Used inside: {usedBy.map((u, i) => <span key={i}>{i > 0 && ', '}<Link className="inline-link" href={`/recipes/${u.recipe_id}`}>{(u.recipes as unknown as { name: string })?.name}</Link></span>)}</p>
      )}
    </div>
  );
}
