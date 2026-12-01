import type { Metadata } from 'next';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAll } from '@/lib/supabase/paging';
import { loadCosting, today } from '@/lib/costing/context';
import { costMenuItem, toIngredientBase, type RecipeCost } from '@/core/costing';
import { Decimal, parseAmount, type Decimal as D } from '@/core/decimal';
import { EQUIPMENT_KIND_LABELS as KIND_LABELS, OIL_FLAG_TEXT, OIL_TYPES, type OilType } from '@/core/fryer';
import { convert, normalizeUnit } from '@/core/units';
import { formatDate, formatMoney, formatQty, formatUnitMoney } from '@/core/format';
import { FryerForm, OilChangedButton, OtherEquipmentForm, RemoveChange, type FryerDraft, type OtherDraft } from './EquipmentForms';

export const metadata: Metadata = { title: 'Equipment' };

const LB = new Decimal('453.59237');
const lbText = (g: D) => `${formatQty(g.dividedBy(LB).toDecimalPlaces(1).toNumber())} lb`;
const qtyStr = (q: unknown) => formatQty(q as number).replace(/,/g, '');
const daysAgo = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);

export default async function EquipmentPage() {
  const ws = await requireWorkspace();
  const canEdit = ['owner', 'manager', 'chef'].includes(ws.org.role);
  const supabase = await createClient();
  const [{ data: equipment }, { data: locations }, { data: changes }] = await Promise.all([
    supabase.from('equipment').select('*').eq('org_id', ws.org.id).order('kind').order('name'),
    supabase.from('locations').select('id, name').eq('org_id', ws.org.id).eq('active', true).order('name'),
    supabase.from('oil_changes').select('id, equipment_id, changed_at, logged_by').eq('org_id', ws.org.id).order('changed_at', { ascending: false }).limit(200),
  ]);
  const fryers = (equipment ?? []).filter((e) => e.kind === 'fryer');
  const others = (equipment ?? []).filter((e) => e.kind !== 'fryer');
  const locs = locations ?? [];
  const locName = new Map(locs.map((l) => [l.id, l.name]));

  // Kitchen roles: costs, fried items, forms.
  const kitchen = canEdit ? await (async () => {
    const [{ data: fried }, { data: menu }, { data: ings }, { data: usage }, { data: plates }, costing] = await Promise.all([
      fetchAll((a, b) => supabase.from('equipment_menu_items').select('equipment_id, menu_item_id, fried_qty, fried_unit').eq('org_id', ws.org.id).order('id').range(a, b)).then((data) => ({ data })),
      fetchAll((a, b) => supabase.from('menu_items').select('id, name, recipe_id').eq('org_id', ws.org.id).order('name').order('id').range(a, b)).then((data) => ({ data })),
      fetchAll((a, b) => supabase.from('ingredients').select('id, name, dimension').eq('org_id', ws.org.id).eq('archived', false).order('name').order('id').range(a, b)).then((data) => ({ data })),
      fetchAll((a, b) => supabase.from('ongoing_usage').select('id, equipment_id, ingredient_id, quantity, unit').eq('org_id', ws.org.id).not('equipment_id', 'is', null).order('id').range(a, b)).then((data) => ({ data })),
      fetchAll((a, b) => supabase.from('recipe_lines').select('id, recipe_id, ingredient_id, quantity, unit, recipes!recipe_lines_recipe_id_fkey!inner(is_plate)').eq('org_id', ws.org.id).eq('recipes.is_plate', true).order('id').range(a, b)).then((data) => ({ data })),
      loadCosting(supabase, ws.org.id, today()),
    ]);
    // Suggested amount fried per order: the heaviest weighed part of the item (e.g. 5 oz chicken on the sandwich).
    const ingDim = new Map((ings ?? []).map((i) => [i.id, i.dimension]));
    const plateOf = new Map((menu ?? []).map((m) => [m.recipe_id, m.id]));
    const suggest: Record<string, { qty: string; unit: 'oz' }> = {};
    const best = new Map<string, D>();
    for (const l of plates ?? []) {
      const mid = plateOf.get(l.recipe_id);
      const u = normalizeUnit(l.unit);
      const q = parseAmount(l.quantity);
      if (!mid || !l.ingredient_id || ingDim.get(l.ingredient_id) !== 'mass' || !u || !q) continue;
      const ozs = convert(q, u, 'oz');
      if (!best.has(mid) || ozs.greaterThan(best.get(mid)!)) best.set(mid, ozs);
    }
    for (const [mid, ozs] of best) suggest[mid] = { qty: ozs.toDecimalPlaces(2).toString(), unit: 'oz' };
    const memo = new Map<string, RecipeCost>();
    const menuCost = new Map((menu ?? []).map((m) => [m.id, costMenuItem(costing.menu.get(m.id)!, costing.ctx, memo)]));
    return { fried: fried ?? [], menu: menu ?? [], ings: ings ?? [], usage: usage ?? [], suggest, costing, menuCost };
  })() : null;

  const menuName = new Map((kitchen?.menu ?? []).map((m) => [m.id, m.name]));
  const ingName = new Map((kitchen?.ings ?? []).map((i) => [i.id, i.name]));
  // Oils and fats first in the "oil you buy" list.
  const isOil = (n: string) => /oil|shortening|tallow|lard|fat|frying/i.test(n);
  const oilOpts = (kitchen?.ings ?? []).filter((i) => i.dimension !== 'count')
    .sort((a, b) => Number(isOil(b.name)) - Number(isOil(a.name)) || a.name.localeCompare(b.name)).map((i) => ({ id: i.id, name: i.name }));
  const emptyFryer: FryerDraft = { name: '', location_id: locs[0]?.id ?? '', capacity_qty: '', capacity_unit: 'lb', oil_ingredient_id: oilOpts.find((o) => /fry/i.test(o.name))?.id ?? '', oil_type: 'canola', tracking: 'schedule', change_every_days: '', items: [{ menu_item_id: '', fried_qty: '', fried_unit: 'oz' }] };
  const emptyOther: OtherDraft = { kind: 'griddle', name: '', location_id: locs[0]?.id ?? '', usage: [{ ingredient_id: '', quantity: '', unit: '' }] };
  const groupOf = (oilId: string | null) => kitchen?.costing.fryerOil.groups.find((g) => g.ingredientId === oilId);

  return (
    <div className="page wide">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Kitchen</p>
          <h1 className="h3">Equipment</h1>
          <p className="muted small">Fryers and other equipment that use up food outside of a recipe. Fryer oil is shared across fried orders by weight fried, from your oil changes and the oil you buy (last 8 weeks).</p>
        </div>
        {canEdit && locs.length > 0 && (
          <div className="head-actions">
            <FryerForm id={null} initial={emptyFryer} locations={locs} oils={oilOpts} menuItems={(kitchen?.menu ?? []).map((m) => ({ id: m.id, name: m.name }))} friedSuggest={kitchen?.suggest ?? {}} label="Add a fryer" />
            <OtherEquipmentForm id={null} initial={emptyOther} locations={locs} ingredients={(kitchen?.ings ?? []).map((i) => ({ id: i.id, name: i.name }))} label="Add other equipment" />
          </div>
        )}
      </header>

      <section aria-labelledby="fry-h">
        <h2 id="fry-h" className="h4">Fryers</h2>
        {!fryers.length ? (
          <p className="muted">{canEdit ? 'No fryers yet. Add one to include fryer oil in the cost of fried items.' : 'No fryers have been set up yet.'}</p>
        ) : (
          <div className="equip-grid">
            {fryers.map((f) => {
              const recent = (changes ?? []).filter((c) => c.equipment_id === f.id);
              const g = groupOf(f.oil_ingredient_id);
              const fo = g?.result.fryers.find((x) => x.id === f.id);
              const items = (kitchen?.fried ?? []).filter((i) => i.equipment_id === f.id);
              const oilType = (f.oil_type ?? 'other') as OilType;
              return (
                <article key={f.id} className="equip-card">
                  <div className="section-row">
                    <h3 className="h4">{f.name}</h3>
                    {canEdit && kitchen && (
                      <FryerForm id={f.id} label="Edit" locations={locs} oils={oilOpts} menuItems={kitchen.menu.map((m) => ({ id: m.id, name: m.name }))} friedSuggest={kitchen.suggest} initial={{
                        name: f.name, location_id: f.location_id, capacity_qty: f.capacity_qty === null ? '' : qtyStr(f.capacity_qty), capacity_unit: (f.capacity_unit ?? 'lb') as FryerDraft['capacity_unit'],
                        oil_ingredient_id: f.oil_ingredient_id ?? '', oil_type: oilType, tracking: (f.tracking ?? 'schedule') as 'schedule' | 'log',
                        change_every_days: f.change_every_days === null ? '' : qtyStr(f.change_every_days),
                        items: items.length ? items.map((i) => ({ menu_item_id: i.menu_item_id, fried_qty: qtyStr(i.fried_qty), fried_unit: i.fried_unit as 'oz' })) : [{ menu_item_id: '', fried_qty: '', fried_unit: 'oz' }],
                      }} />
                    )}
                  </div>
                  <p className="muted small">
                    {locs.length > 1 && <>{locName.get(f.location_id)} · </>}
                    {f.capacity_qty !== null ? `${formatQty(f.capacity_qty)} ${f.capacity_unit}` : 'Size not set'} · {OIL_TYPES[oilType].label}
                    {kitchen && f.oil_ingredient_id && <> · {ingName.get(f.oil_ingredient_id) ?? 'oil'}</>}
                  </p>
                  {f.tracking === 'log' ? (
                    <div className="oil-log">
                      <OilChangedButton equipmentId={f.id} name={f.name} />
                      <p className="small">{recent[0] ? <>Last changed {formatDate(recent[0].changed_at)} ({daysAgo(recent[0].changed_at) === 0 ? 'today' : `${daysAgo(recent[0].changed_at)} day${daysAgo(recent[0].changed_at) === 1 ? '' : 's'} ago`}) · {(() => { const n = recent.filter((c) => daysAgo(c.changed_at) < 28).length; return `${n} change${n === 1 ? '' : 's'} in the last 4 weeks`; })()}</> : 'No changes logged yet.'}</p>
                      {canEdit && recent.length > 0 && (
                        <details className="small"><summary>Change log</summary>
                          <ul className="plain-list">{recent.slice(0, 12).map((c) => <li key={c.id}>{new Date(c.changed_at).toLocaleString()} <RemoveChange id={c.id} /></li>)}</ul>
                        </details>
                      )}
                    </div>
                  ) : (
                    <p className="small">Fixed schedule: oil changed every {f.change_every_days !== null ? formatQty(f.change_every_days) : '?'} days.</p>
                  )}

                  {kitchen && (
                    <>
                      {items.length > 0 ? (
                        <table className="table compact">
                          <thead><tr><th scope="col">Fried here</th><th scope="col" className="num">Per order</th><th scope="col" className="num">Oil per order</th></tr></thead>
                          <tbody>{items.map((i) => {
                            const mc = kitchen.menuCost.get(i.menu_item_id);
                            return (
                              <tr key={i.menu_item_id}><td>{menuName.get(i.menu_item_id)}</td><td className="num tnum">{formatQty(i.fried_qty)} {i.fried_unit}</td>
                                <td className="num tnum">{mc?.oil ? formatUnitMoney(mc.oil) : <span className="muted">not yet</span>}</td></tr>
                            );
                          })}</tbody>
                        </table>
                      ) : <p className="small warn-text">No fried items yet. Edit the fryer to add what’s fried in it.</p>}
                      {fo && fo.friedG.greaterThan(0) && (
                        <p className="small muted">Last {g ? Math.round((Date.parse(g.windowEnd) - Date.parse(g.windowStart)) / 86_400_000) + 1 : 56} days: {lbText(fo.dumpedG)} dumped + {lbText(fo.topOffG)} top-off for {lbText(fo.friedG)} of food fried{fo.costPerKgFried ? ` · ${formatMoney(fo.costPerKgFried.times(LB).dividedBy(1000))} of oil per lb fried` : ''}.</p>
                      )}
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
        {kitchen && kitchen.costing.fryerOil.groups.map((g) => {
          const notes = [
            ...g.result.flags.map((fl) => OIL_FLAG_TEXT(fl, lbText)),
            ...(g.usedInRecipes ? [`${g.ingredientName} is also used in recipes, so some of it isn’t fryer oil. Use a separate “Fryer oil” ingredient for the fryers.`] : []),
            ...(g.alsoWeeklyUsage ? [`${g.ingredientName} is also set as weekly usage in the Setup assistant, so it would be counted twice. Remove it there.`] : []),
          ];
          return (
            <div key={g.ingredientId} className="oil-summary">
              <h3 className="label-head">{g.ingredientName}: {formatDate(g.windowStart)} – {formatDate(g.windowEnd)}</h3>
              <p className="small">Bought {lbText(g.result.boughtG)} · dumped at oil changes {lbText(g.result.dumpedG)} · top-off {lbText(g.result.topOffG)}{g.pricePerG ? ` · price ${formatMoney(g.pricePerG.times(LB))}/lb` : ''} (weight from volume at {g.densityGPerMl.toString()} g/ml)</p>
              {notes.length > 0 && <ul className="issue-list">{notes.map((t) => <li key={t}>{t}</li>)}</ul>}
            </div>
          );
        })}
        {kitchen && kitchen.costing.fryerOil.unlinkedFryers.length > 0 && (
          <ul className="issue-list"><li>{kitchen.costing.fryerOil.unlinkedFryers.join(', ')}: choose the oil you buy for it, so its oil can be priced.</li></ul>
        )}
      </section>

      <section aria-labelledby="other-h">
        <h2 id="other-h" className="h4">Other equipment</h2>
        {!others.length ? <p className="muted small">Griddles, grills, smokers and soda fountains often use up food that isn’t in any recipe (butter on the flat-top, syrup in the soda gun). Add them to count it.</p> : (
          <div className="equip-grid">
            {others.map((e) => {
              const uses = (kitchen?.usage ?? []).filter((u) => u.equipment_id === e.id);
              return (
                <article key={e.id} className="equip-card">
                  <div className="section-row">
                    <h3 className="h4">{e.name}</h3>
                    {canEdit && kitchen && <OtherEquipmentForm id={e.id} label="Edit" locations={locs} ingredients={kitchen.ings.map((i) => ({ id: i.id, name: i.name }))} initial={{
                      kind: e.kind as OtherDraft['kind'], name: e.name, location_id: e.location_id,
                      usage: uses.length ? uses.map((u) => ({ ingredient_id: u.ingredient_id, quantity: qtyStr(u.quantity), unit: u.unit as OtherDraft['usage'][number]['unit'] })) : [{ ingredient_id: '', quantity: '', unit: '' }],
                    }} />}
                  </div>
                  <p className="muted small">{KIND_LABELS[e.kind as keyof typeof KIND_LABELS] ?? e.kind}{locs.length > 1 && <> · {locName.get(e.location_id)}</>}</p>
                  {kitchen && (uses.length ? (
                    <ul className="plain-list small">{uses.map((u) => {
                      const ing = kitchen.costing.ctx.ingredients.get(u.ingredient_id);
                      const price = kitchen.costing.ctx.prices.get(u.ingredient_id);
                      const q = parseAmount(u.quantity);
                      const b = ing && q ? toIngredientBase(q, u.unit, ing) : null;
                      const cost = ing && price && b?.ok ? b.value.times(price).dividedBy(ing.yieldPct.dividedBy(100)) : null;
                      return <li key={u.id}>{ingName.get(u.ingredient_id)}: {formatQty(u.quantity)} {u.unit} a week <span className="muted">· {cost ? `${formatMoney(cost)} a week` : 'no price yet'}</span></li>;
                    })}</ul>
                  ) : <p className="small muted">Nothing it uses up has been added.</p>)}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
