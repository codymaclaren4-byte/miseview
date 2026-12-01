import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { loadCosting, today } from '@/lib/costing/context';
import { costMenuItem, ISSUE_TEXT, type RecipeCost, type YieldUnit } from '@/core/costing';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatMoney, formatPct, formatQty } from '@/core/format';
import { MenuItemForm } from './MenuItemForm';
import { TargetForm } from './TargetForm';

export const metadata: Metadata = { title: 'Menu' };

function pctClass(pct: Decimal | null, target: Decimal) {
  if (!pct) return '';
  if (pct.lessThanOrEqualTo(target)) return 'pct-good';
  if (pct.lessThanOrEqualTo(target.plus(5))) return 'pct-warn';
  return 'pct-bad';
}

export default async function MenuPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const [{ data: items }, { data: org }, { data: recipes }, costing] = await Promise.all([
    supabase.from('menu_items').select('id, name, price, recipe_id, serving_qty, serving_unit, category, active').eq('org_id', ws.org.id).order('name'),
    supabase.from('organizations').select('target_food_cost_pct').eq('id', ws.org.id).single(),
    supabase.from('recipes').select('id, name, yield_unit, is_prep').eq('org_id', ws.org.id).order('name'),
    loadCosting(supabase, ws.org.id, today()),
  ]);
  const target = parseAmount(org?.target_food_cost_pct) ?? new Decimal(30);
  const memo = new Map<string, RecipeCost>();
  const rows = (items ?? []).map((m) => {
    const item = costing.menu.get(m.id)!;
    return { m, c: costMenuItem(item, costing.ctx, memo) };
  });
  const active = rows.filter((r) => r.m.active);
  const costed = active.filter((r) => r.c.cost && r.c.foodCostPct);
  const avg = costed.length ? costed.reduce((s, r) => s.plus(r.c.foodCostPct!), new Decimal(0)).dividedBy(costed.length) : null;
  const recipeOpts = (recipes ?? []).map((r) => ({ id: r.id, name: r.name, yieldUnit: r.yield_unit }));
  const onMenu = new Set((items ?? []).map((m) => m.recipe_id).filter(Boolean));
  const notOnMenu = (recipes ?? []).filter((r) => !r.is_prep && !onMenu.has(r.id));
  const canDelete = ws.org.role === 'owner' || ws.org.role === 'manager';

  return (
    <div className="page wide">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Kitchen</p>
          <h1 className="h3">Menu</h1>
          <p className="muted small">Plate cost from your recipes at today’s ingredient prices. Green is at or under your food cost target, amber is within 5 points, red is above.</p>
        </div>
        <div className="head-actions"><MenuItemForm id={null} recipes={recipeOpts} label="Add menu item" /></div>
      </header>

      <dl className="kpis">
        <div><dt>Items on the menu</dt><dd className="tnum">{active.length}</dd></div>
        <div><dt>Fully costed</dt><dd className="tnum">{active.filter((r) => r.c.complete).length}<small>of {active.length}</small></dd></div>
        <div><dt>Average food cost</dt><dd className={`tnum ${pctClass(avg, target)}`}>{avg ? formatPct(avg) : '—'}<small>simple average of costed items</small></dd></div>
        <div><dt>Target</dt><dd className="tnum">{formatPct(target)}<TargetForm current={target.toString()} canEdit={canDelete} /></dd></div>
      </dl>

      {!rows.length ? (
        <section className="empty-panel">
          <h2 className="h4">No menu items yet</h2>
          <p className="muted">Add the dishes you sell with their price, and link each to its recipe to see plate cost and margin.</p>
        </section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th scope="col">Item</th><th scope="col" className="num">Price</th><th scope="col" className="num">Plate cost</th><th scope="col" className="num">Margin</th><th scope="col" className="num">Food cost</th><th scope="col">Recipe</th><th scope="col"><span className="sr-only">Edit</span></th></tr></thead>
            <tbody>{rows.map(({ m, c }) => (
              <tr key={m.id} className={m.active ? '' : 'muted-row'}>
                <td><strong>{m.name}</strong>{!m.active && <span className="tag"> Off menu</span>}{m.category && <span className="muted small"> · {m.category}</span>}
                  {!c.complete && c.issues.length > 0 && <ul className="line-flags">{[...new Set(c.issues.map(ISSUE_TEXT))].slice(0, 2).map((t) => <li key={t}>{t}</li>)}</ul>}
                </td>
                <td className="num tnum">{formatMoney(m.price)}</td>
                <td className="num tnum">{c.cost ? <>{formatMoney(c.cost)}{!c.complete && '+'}</> : '—'}</td>
                <td className="num tnum">{c.margin ? formatMoney(c.margin) : '—'}</td>
                <td className={`num tnum ${pctClass(c.foodCostPct, target)}`}>{c.foodCostPct ? <>{formatPct(c.foodCostPct)}{!c.complete && '+'}</> : '—'}</td>
                <td>{m.recipe_id ? <Link className="inline-link" href={`/recipes/${m.recipe_id}`}>{costing.ctx.recipes.get(m.recipe_id)?.name}</Link> : <span className="muted">None</span>}
                  {m.recipe_id && <span className="muted small"> · {formatQty(m.serving_qty)} {m.serving_unit === 'portion' ? 'portion' : m.serving_unit}</span>}</td>
                <td className="actions"><MenuItemForm id={m.id} recipes={recipeOpts} canDelete={canDelete} initial={{
                  name: m.name, price: parseAmount(m.price)?.toFixed(2) ?? '', recipe_id: m.recipe_id ?? '', serving_qty: formatQty(m.serving_qty).replace(/,/g, ''),
                  serving_unit: m.serving_unit as YieldUnit, category: m.category ?? '', active: m.active,
                }} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {notOnMenu.length > 0 && (
        <p className="muted small">Recipes not on the menu yet: {notOnMenu.slice(0, 8).map((r) => r.name).join(', ')}{notOnMenu.length > 8 ? ` and ${notOnMenu.length - 8} more` : ''}. Use “Add menu item” and pick the recipe.</p>
      )}
      <p className="fine">“+” means some ingredients can’t be costed yet (no price or missing amounts), so the real cost is higher. Open the recipe to see what’s missing.</p>
    </div>
  );
}
