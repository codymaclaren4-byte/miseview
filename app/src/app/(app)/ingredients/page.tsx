import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAllData } from '@/lib/supabase/paging';
import { categoryLabel } from '@/core/categories';
import { ingredientPrices, DIMENSION_LABEL } from '@/core/display';
import { formatDate } from '@/core/format';
import type { Dimension } from '@/core/units';
import { NewIngredientForm } from './NewIngredientForm';

export const metadata: Metadata = { title: 'Ingredients' };

export default async function IngredientsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const sp = await searchParams;
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: ingredients }, { data: prices }, { data: uses }, { count: unmatched }] = await Promise.all([
    fetchAllData((a, b) => supabase.from('ingredients').select('id, name, category, dimension, yield_pct, not_food, archived').eq('org_id', ws.org.id).order('name').order('id').range(a, b)),
    supabase.rpc('ingredient_prices_as_of', { p_org: ws.org.id, p_date: today }),
    fetchAllData((a, b) => supabase.from('recipe_lines').select('id, ingredient_id').eq('org_id', ws.org.id).not('ingredient_id', 'is', null).order('id').range(a, b)),
    supabase.from('invoice_lines').select('id, invoices!inner(status)', { count: 'exact', head: true })
      .eq('org_id', ws.org.id).eq('kind', 'product').neq('category', 'equipment').is('ingredient_id', null).in('invoices.status', ['needs_review', 'approved']),
  ]);
  const priceBy = new Map((prices ?? []).map((p) => [p.ingredient_id, p]));
  const useCount = new Map<string, number>();
  for (const u of uses ?? []) useCount.set(u.ingredient_id!, (useCount.get(u.ingredient_id!) ?? 0) + 1);
  const q = (sp.q ?? '').trim().toLowerCase();
  const list = (ingredients ?? []).filter((i) => !i.archived && (!q || i.name.toLowerCase().includes(q)));

  return (
    <div className="page wide">
      {sp.notice === 'deleted' && <p className="notice">Ingredient deleted.</p>}
      <header className="page-head row">
        <div>
          <p className="eyebrow">Kitchen</p>
          <h1 className="h3">Ingredients</h1>
          <p className="muted small">Prices come from your approved invoices: the most recent purchase is used for current costs.</p>
        </div>
        <div className="head-actions"><NewIngredientForm /></div>
      </header>

      {(unmatched ?? 0) > 0 && (
        <section className="batch-panel">
          <strong>{unmatched} purchased item{unmatched === 1 ? '' : 's'} not linked to an ingredient yet.</strong>
          <span>Link them so their prices flow into your recipe costs.</span>
          <Link className="btn btn-sm" href="/ingredients/match">Match purchases</Link>
        </section>
      )}

      <form className="month-filter" action="/ingredients">
        <label className="sr-only" htmlFor="q">Search ingredients</label>
        <input id="q" name="q" defaultValue={sp.q ?? ''} placeholder="Search ingredients" className="search" />
        <button className="btn btn-sm btn-ghost" type="submit">Search</button>
      </form>

      {!list.length ? (
        <section className="empty-panel">
          <h2 className="h4">{q ? 'No ingredients match' : 'No ingredients yet'}</h2>
          <p className="muted">{q ? 'Try another search.' : 'Ingredients are created when you match items from your invoices, when you import recipes, or by hand with “New ingredient”.'}</p>
        </section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th scope="col">Ingredient</th><th scope="col">Category</th><th scope="col">Measured</th><th scope="col" className="num">Current price</th><th scope="col">Last bought</th><th scope="col" className="num">Recipes</th></tr></thead>
            <tbody>
              {list.map((i) => {
                const p = priceBy.get(i.id);
                const shown = p ? ingredientPrices(p.cost_per_base, i.dimension as Dimension) : [];
                return (
                  <tr key={i.id} className="clickable">
                    <td><Link className="row-link" href={`/ingredients/${i.id}`}>{i.name}</Link>{i.not_food && <span className="tag"> Not food</span>}{Number(i.yield_pct) < 100 && <span className="muted small"> · {Number(i.yield_pct)}% usable</span>}</td>
                    <td>{categoryLabel(i.category)}</td>
                    <td className="muted">{DIMENSION_LABEL[i.dimension as Dimension]}</td>
                    <td className="num tnum">{shown[0]?.text ?? <span className="muted">No price yet</span>}</td>
                    <td className="tnum">{p ? <>{formatDate(p.invoice_date)}<span className="muted small"> · {p.supplier_name ?? '—'}</span></> : '—'}</td>
                    <td className="num tnum">{useCount.get(i.id) ?? 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
