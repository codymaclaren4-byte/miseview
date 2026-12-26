import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAll } from '@/lib/supabase/paging';
import { loadCosting, today } from '@/lib/costing/context';
import { costMenuItem, ISSUE_TEXT, type RecipeCost, type YieldUnit } from '@/core/costing';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatMoney, formatPct, formatQty, formatUnitMoney } from '@/core/format';
import { MenuItemForm, type MenuDraft, type Part, type PartIngredient, type PartRecipe } from './MenuItemForm';
import { TargetForm } from './TargetForm';

export const metadata: Metadata = { title: 'Menu' };

function pctClass(pct: Decimal | null, target: Decimal) {
  if (!pct) return '';
  if (pct.lessThanOrEqualTo(target)) return 'pct-good';
  if (pct.lessThanOrEqualTo(target.plus(5))) return 'pct-warn';
  return 'pct-bad';
}
const qtyStr = (q: unknown) => formatQty(q as number).replace(/,/g, '');

export default async function MenuPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  // Owners/managers see what the POS sync found (chefs can't read POS connections; that's fine).
  const { data: posList } = await supabase.from('pos_connections').select('provider, menu_new_items, menu_prices_updated, menu_synced_at, auto_menu_prices').eq('org_id', ws.org.id).order('provider');
  // Paged: the API returns at most 1,000 rows per request, and an incomplete parts list must never be edited and saved.
  const [items, { data: org }, recipes, ings, plateLines, costing] = await Promise.all([
    fetchAll((a, b) => supabase.from('menu_items').select('id, name, price, recipe_id, serving_qty, serving_unit, category, active, sales_category, source, auto_added_at, updated_at').eq('org_id', ws.org.id).order('name').order('id').range(a, b)),
    supabase.from('organizations').select('target_food_cost_pct').eq('id', ws.org.id).single(),
    fetchAll((a, b) => supabase.from('recipes').select('id, name, yield_unit, is_prep, is_plate').eq('org_id', ws.org.id).order('name').order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('ingredients').select('id, name, dimension').eq('org_id', ws.org.id).eq('archived', false).order('name').order('id').range(a, b)),
    fetchAll((a, b) => supabase.from('recipe_lines').select('id, recipe_id, position, ingredient_id, sub_recipe_id, quantity, unit, note, recipes!recipe_lines_recipe_id_fkey!inner(is_plate)')
      .eq('org_id', ws.org.id).eq('recipes.is_plate', true).order('recipe_id').order('position').order('id').range(a, b)),
    loadCosting(supabase, ws.org.id, today()),
  ]);
  const plateIds = (recipes ?? []).filter((r) => r.is_plate).map((r) => r.id);
  const linesByPlate = new Map<string, NonNullable<typeof plateLines>>();
  for (const l of plateLines ?? []) linesByPlate.set(l.recipe_id, [...(linesByPlate.get(l.recipe_id) ?? []), l]);

  const target = parseAmount(org?.target_food_cost_pct) ?? new Decimal(30);
  const memo = new Map<string, RecipeCost>();
  const isPlate = new Set(plateIds);
  // What an item still needs before it can be costed (items added from the POS start with nothing).
  const needsOf = (m: { recipe_id: string | null; price: unknown }) => [...(m.recipe_id ? [] : ['what goes in it']), ...(m.price === null || m.price === undefined ? ['a price'] : [])];
  const rows = (items ?? []).map((m) => ({ m, c: costMenuItem(costing.menu.get(m.id)!, costing.ctx, memo), needs: needsOf(m) }))
    // Items on the menu that need details come first.
    .sort((a, b) => Number(b.m.active && b.needs.length > 0) - Number(a.m.active && a.needs.length > 0));
  const incomplete = rows.filter((r) => r.m.active && r.needs.length > 0);
  const fromPos = incomplete.filter((r) => r.m.source === 'square' || r.m.source === 'toast').length;
  const active = rows.filter((r) => r.m.active);
  // Only fully costed items count: an item with no ingredient prices yet costs "$0", which would drag the average to 0%.
  const costed = active.filter((r) => r.c.complete && r.c.cost?.greaterThan(0) && r.c.foodCostPct);
  const avg = costed.length ? costed.reduce((s, r) => s.plus(r.c.foodCostPct!), new Decimal(0)).dividedBy(costed.length) : null;
  const partRecipes: PartRecipe[] = (recipes ?? []).filter((r) => !r.is_plate).map((r) => ({ id: r.id, name: r.name, yieldUnit: r.yield_unit, isPrep: r.is_prep }));
  const partIngredients = (ings ?? []) as PartIngredient[];
  const usedRecipes = new Set<string>();
  for (const ls of linesByPlate.values()) for (const l of ls) if (l.sub_recipe_id) usedRecipes.add(l.sub_recipe_id);
  for (const m of items ?? []) if (m.recipe_id && !isPlate.has(m.recipe_id)) usedRecipes.add(m.recipe_id);
  const notOnMenu = (recipes ?? []).filter((r) => !r.is_prep && !r.is_plate && !usedRecipes.has(r.id));
  const canDelete = ws.org.role === 'owner' || ws.org.role === 'manager';

  const partsOf = (m: NonNullable<typeof items>[number]): Part[] => {
    if (m.recipe_id && isPlate.has(m.recipe_id)) {
      return (linesByPlate.get(m.recipe_id) ?? []).map((l) => ({
        ref: l.ingredient_id ? `i:${l.ingredient_id}` : `r:${l.sub_recipe_id}`, quantity: l.quantity === null ? '' : qtyStr(l.quantity), unit: (l.unit ?? '') as YieldUnit | '', note: l.note ?? '',
      }));
    }
    // Older items linked to a whole recipe: that recipe becomes the first part.
    if (m.recipe_id) return [{ ref: `r:${m.recipe_id}`, quantity: qtyStr(m.serving_qty), unit: m.serving_unit as YieldUnit, note: '' }];
    return [{ ref: '', quantity: '', unit: '', note: '' }];
  };
  const draftOf = (m: NonNullable<typeof items>[number]): MenuDraft => ({
    name: m.name, price: parseAmount(m.price)?.toFixed(2) ?? '', category: m.category ?? '', active: m.active, sales_category: m.sales_category as 'food' | 'alcohol', parts: partsOf(m), updated_at: m.updated_at,
  });
  const summary = (m: NonNullable<typeof items>[number]) => {
    if (!m.recipe_id) return null;
    if (!isPlate.has(m.recipe_id)) return costing.ctx.recipes.get(m.recipe_id)?.name ?? null;
    const name = (l: NonNullable<typeof plateLines>[number]) => (l.ingredient_id ? costing.ctx.ingredients.get(l.ingredient_id)?.name : costing.ctx.recipes.get(l.sub_recipe_id!)?.name) ?? '?';
    const ls = linesByPlate.get(m.recipe_id) ?? [];
    return ls.slice(0, 4).map((l) => `${formatQty(l.quantity)} ${l.unit === 'portion' ? 'portion' : l.unit} ${name(l)}`).join(', ') + (ls.length > 4 ? `, +${ls.length - 4} more` : '');
  };

  return (
    <div className="page wide">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Kitchen</p>
          <h1 className="h3">Menu</h1>
          <p className="muted small">Plate cost from each item’s parts at today’s ingredient prices, including attached marinades and breading. Green is at or under your food cost target, amber is within 5 points, red is above.</p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-ghost" href="/menu/import">Import from POS</Link>
          <MenuItemForm id={null} ingredients={partIngredients} recipes={partRecipes} label="Add menu item" />
        </div>
      </header>
      {incomplete.length > 0 && (
        <p className="notice warn-notice" role="status">
          <strong>{incomplete.length} menu item{incomplete.length === 1 ? ' needs' : 's need'} details</strong>{fromPos ? ` (${fromPos} added automatically from your POS)` : ''}. They’re listed first and marked “Needs details”. Click <em>Edit</em> on each to add what goes in it{incomplete.some((r) => r.needs.includes('a price')) ? ' and its price' : ''}, so MiseView can work out its cost. Not a dish (merchandise, a modifier)? Turn off “On the menu now” or delete it; it won’t be added again.
        </p>
      )}
      {(posList ?? []).filter((p) => p.menu_prices_updated > 0 && p.auto_menu_prices).map((p) => (
        <p key={p.provider} className="notice">{p.menu_prices_updated} price{p.menu_prices_updated === 1 ? ' was' : 's were'} updated from {p.provider === 'toast' ? 'Toast' : 'Square'}{p.menu_synced_at ? ` on ${new Date(p.menu_synced_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}.</p>
      ))}

      <dl className="kpis">
        <div><dt>Items on the menu</dt><dd className="tnum">{active.length}</dd></div>
        <div><dt>Fully costed</dt><dd className="tnum">{active.filter((r) => r.c.complete).length}<small>of {active.length}</small></dd></div>
        <div><dt>Average food cost</dt><dd className={`tnum ${pctClass(avg, target)}`}>{avg ? formatPct(avg) : '—'}<small>{costed.length ? `simple average of ${costed.length} fully costed item${costed.length === 1 ? '' : 's'}` : 'no item is fully costed yet'}</small></dd></div>
        <div><dt>Target</dt><dd className="tnum">{formatPct(target)}<TargetForm current={target.toString()} canEdit={canDelete} /></dd></div>
      </dl>

      {!rows.length ? (
        <section className="empty-panel">
          <h2 className="h4">No menu items yet</h2>
          <p className="muted">Add the dishes you sell with their price and what goes into one order (ingredients and prep recipes with amounts) to see plate cost and margin.</p>
        </section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th scope="col">Item</th><th scope="col" className="num">Price</th><th scope="col" className="num">Plate cost</th><th scope="col" className="num">Margin</th><th scope="col" className="num">Food cost</th><th scope="col">What goes in</th><th scope="col"><span className="sr-only">Edit</span></th></tr></thead>
            <tbody>{rows.map(({ m, c, needs }) => {
              const s = summary(m);
              return (
                <tr key={m.id} className={m.active ? '' : 'muted-row'}>
                  <td><strong>{m.name}</strong>{!m.active && <span className="tag"> Off menu</span>}{m.sales_category === 'alcohol' && <span className="tag"> Bar</span>}{m.category && <span className="muted small"> · {m.category}</span>}
                    {m.active && needs.length > 0 && <div><span className="badge badge-warn">Needs details</span> <span className="small warn-text">Add {needs.join(' and ')}{m.source === 'square' || m.source === 'toast' ? ` · added from ${m.source === 'toast' ? 'Toast' : 'Square'}` : ''}</span></div>}
                    {!c.complete && c.issues.length > 0 && !(m.active && needs.length > 0) && <ul className="line-flags">{[...new Set(c.issues.map(ISSUE_TEXT))].slice(0, 2).map((t) => <li key={t}>{t}</li>)}</ul>}
                  </td>
                  <td className="num tnum">{formatMoney(m.price)}</td>
                  <td className="num tnum">{c.cost ? <>{formatMoney(c.cost)}{!c.complete && '+'}</> : '—'}{c.oil && <span className="addon-note">incl. {formatUnitMoney(c.oil)} fryer oil</span>}</td>
                  <td className="num tnum">{c.margin ? formatMoney(c.margin) : '—'}</td>
                  <td className={`num tnum ${pctClass(c.cost?.greaterThan(0) ? c.foodCostPct : null, target)}`}>{c.foodCostPct && c.cost?.greaterThan(0) ? <>{formatPct(c.foodCostPct)}{!c.complete && '+'}</> : '—'}</td>
                  <td className="small">{s ? <Link className="inline-link" href={`/recipes/${m.recipe_id}`}>{s}</Link> : <span className="muted">Nothing added yet</span>}</td>
                  <td className="actions"><MenuItemForm id={m.id} ingredients={partIngredients} recipes={partRecipes} canDelete={canDelete} initial={draftOf(m)} /></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {notOnMenu.length > 0 && (
        <p className="muted small">Recipes not on the menu yet: {notOnMenu.slice(0, 8).map((r) => r.name).join(', ')}{notOnMenu.length > 8 ? ` and ${notOnMenu.length - 8} more` : ''}. Use “Add menu item” and add the recipe as a part.</p>
      )}
      <p className="fine">“+” means some parts can’t be costed yet (no price or missing amounts), so the real cost is higher. Click “What goes in” to see the cost of each part.</p>
    </div>
  );
}
