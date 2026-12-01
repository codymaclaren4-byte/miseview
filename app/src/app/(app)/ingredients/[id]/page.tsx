import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { ingredientPrices } from '@/core/display';
import { formatDate, formatMoney, formatQty } from '@/core/format';
import type { Dimension } from '@/core/units';
import type { CategoryId } from '@/core/categories';
import { EditIngredient } from './EditIngredient';
import { UnlinkButton } from './UnlinkButton';
import { parseAmount } from '@/core/decimal';
import { convert } from '@/core/units';

/** Shows a stored piece weight in oz when it's a round oz value (8 oz), otherwise in grams exactly as stored. */
function eachWeightDraft(g: unknown): { each_weight: string; each_unit: 'oz' | 'g' } {
  const grams = parseAmount(g);
  if (!grams) return { each_weight: '', each_unit: 'oz' };
  const oz = convert(grams, 'g', 'oz');
  return oz.toDecimalPlaces(2).minus(oz).abs().lessThan('0.0005')
    ? { each_weight: oz.toDecimalPlaces(2).toString(), each_unit: 'oz' }
    : { each_weight: grams.toString(), each_unit: 'g' };
}

export const metadata: Metadata = { title: 'Ingredient' };

export default async function IngredientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const { data: ing } = await supabase.from('ingredients').select('*').eq('id', id).maybeSingle();
  if (!ing) notFound();
  const [{ data: history }, { data: usedIn }, { data: linked }, { data: attached }] = await Promise.all([
    supabase.rpc('ingredient_price_history', { p_ingredient: id }),
    supabase.from('recipe_lines').select('recipe_id, quantity, unit, recipes!recipe_lines_recipe_id_fkey(name, is_plate)').eq('ingredient_id', id),
    supabase.from('invoice_lines').select('id, description, cost_per_base, pack_text, unit_price, quantity_unit, invoices(id, invoice_date, supplier_name, status)').eq('ingredient_id', id).limit(300),
    supabase.from('ingredient_addons').select('addon_recipe_id, batches, covers_qty, covers_unit, recipes(name)').eq('ingredient_id', id),
  ]);
  const dim = ing.dimension as Dimension;
  const current = history?.[0];
  const unpriced = (linked ?? []).filter((l) => l.cost_per_base === null);

  return (
    <div className="page wide">
      <p className="crumbs"><Link href="/ingredients" className="inline-link">Ingredients</Link></p>
      <header className="page-head row">
        <div>
          <p className="eyebrow">Ingredient</p>
          <h1 className="h3">{ing.name}</h1>
          <p className="muted small">{current ? <>Current price {ingredientPrices(current.cost_per_base, dim).map((p) => p.text).join(' · ')} — from {current.supplier_name ?? 'supplier'}, {formatDate(current.invoice_date)}</> : 'No approved purchase yet, so no price.'}</p>
        </div>
      </header>

      {unpriced.length > 0 && (
        <p className="notice">
          {unpriced.length} linked purchase{unpriced.length === 1 ? '' : 's'} can’t be priced: the pack size is unclear, or it was bought by {dim === 'mass' ? 'volume' : 'weight'} while this ingredient is measured by {dim === 'mass' ? 'weight' : dim === 'volume' ? 'volume' : 'count'}. Fix the invoice line, or add a density below.
        </p>
      )}

      <EditIngredient id={ing.id} initial={{
        name: ing.name, category: ing.category as CategoryId, dimension: dim, density: ing.density_g_per_ml === null ? '' : String(ing.density_g_per_ml),
        yield_pct: String(ing.yield_pct), not_food: ing.not_food, notes: ing.notes ?? '',
        ...eachWeightDraft(ing.each_weight_g),
      }} canDelete={ws.org.role === 'owner' || ws.org.role === 'manager'} />

      <section aria-labelledby="hist-h">
        <h2 id="hist-h" className="h4">Price history</h2>
        {!history?.length ? <p className="muted">Prices appear here from approved invoices linked to this ingredient.</p> : (
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th scope="col">Invoice date</th><th scope="col">Supplier</th><th scope="col">As printed</th><th scope="col" className="num">Unit price</th><th scope="col" className="num">Comparable price</th></tr></thead>
              <tbody>{history.map((h, i) => (
                <tr key={`${h.invoice_id}-${i}`}>
                  <td className="tnum"><Link className="inline-link" href={`/invoices/${h.invoice_id}`}>{formatDate(h.invoice_date)}</Link></td>
                  <td>{h.supplier_name ?? '—'}</td>
                  <td className="muted small">{h.description}</td>
                  <td className="num tnum">{formatMoney(h.unit_price)}{h.quantity_unit ? ` / ${h.quantity_unit}` : ''}</td>
                  <td className="num tnum">{ingredientPrices(h.cost_per_base, dim)[0]?.text ?? '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="used-h">
        <h2 id="used-h" className="h4">Used in recipes and menu items</h2>
        {!usedIn?.length ? <p className="muted">Not used in any recipe or menu item yet.</p> : (
          <ul className="plain-list">{usedIn.map((u, i) => {
            const r = u.recipes as unknown as { name: string; is_plate: boolean } | null;
            return <li key={i}><Link className="inline-link" href={`/recipes/${u.recipe_id}`}>{r?.name}</Link>{r?.is_plate && <span className="tag"> Menu item</span>} <span className="muted small">{formatQty(u.quantity)} {u.unit === 'portion' ? 'portion' : u.unit ?? ''}</span></li>;
          })}</ul>
        )}
      </section>

      <section aria-labelledby="att-h">
        <h2 id="att-h" className="h4">Attached costs (marinade, breading, brine)</h2>
        {!attached?.length ? <p className="muted small">None. To add one, open the marinade or breading recipe and use “Attach to an ingredient”.</p> : (
          <ul className="plain-list">{attached.map((a) => (
            <li key={a.addon_recipe_id}><Link className="inline-link" href={`/recipes/${a.addon_recipe_id}`}>{(a.recipes as unknown as { name: string })?.name}</Link> <span className="muted small">{formatQty(a.batches)} batch{formatQty(a.batches) === '1' ? '' : 'es'} per {formatQty(a.covers_qty)} {a.covers_unit} of {ing.name}. Added automatically wherever {ing.name} is used.</span></li>
          ))}</ul>
        )}
      </section>

      <section aria-labelledby="linked-h">
        <h2 id="linked-h" className="h4">Linked purchases</h2>
        {!linked?.length ? <p className="muted">No invoice lines linked yet. <Link className="inline-link" href="/ingredients/match">Match purchases</Link></p> : (
          <ul className="plain-list">{linked.map((l) => {
            const inv = l.invoices as unknown as { id: string; invoice_date: string | null; supplier_name: string | null; status: string };
            return (
              <li key={l.id}>
                <Link className="inline-link" href={`/invoices/${inv.id}`}>{l.description}</Link>
                <span className="muted small"> · {inv.supplier_name ?? '—'} · {formatDate(inv.invoice_date)}{inv.status !== 'approved' ? ' · not approved yet' : ''}{l.cost_per_base === null ? ' · can’t be priced' : ''}</span>
                <UnlinkButton lineId={l.id} />
              </li>
            );
          })}</ul>
        )}
      </section>
    </div>
  );
}
