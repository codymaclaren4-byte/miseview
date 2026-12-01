import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAllData } from '@/lib/supabase/paging';
import { loadCosting, today } from '@/lib/costing/context';
import { costRecipe, UNIT_LABELS, type RecipeCost, type YieldUnit } from '@/core/costing';
import { formatMoney, formatQty } from '@/core/format';

export const metadata: Metadata = { title: 'Recipes' };

type RecipeRow = { id: string; name: string; is_prep: boolean; yield_qty: number; yield_unit: string; category: string | null; status: string; cost: RecipeCost };

function RecipeTable({ items }: { items: RecipeRow[] }) {
return (
  <div className="table-wrap">
    <table className="table">
      <thead><tr><th scope="col">Recipe</th><th scope="col">Makes</th><th scope="col" className="num">Total cost</th><th scope="col" className="num">Cost per unit</th><th scope="col">Status</th></tr></thead>
      <tbody>{items.map((r) => (
        <tr key={r.id} className="clickable">
          <td><Link className="row-link" href={`/recipes/${r.id}`}>{r.name}</Link>{r.is_prep && <span className="tag"> Prep</span>}{r.category && <span className="muted small"> · {r.category}</span>}</td>
          <td className="tnum">{formatQty(r.yield_qty)} {UNIT_LABELS[r.yield_unit as YieldUnit] ?? r.yield_unit}</td>
          <td className="num tnum">{formatMoney(r.cost.total)}{!r.cost.complete && <span className="muted">+</span>}</td>
          <td className="num tnum">{formatMoney(r.cost.perYieldUnit, 'USD', r.cost.perYieldUnit.lessThan(1) ? 4 : 2)} / {r.yield_unit === 'portion' ? 'portion' : r.yield_unit}</td>
          <td>{r.status === 'draft' ? <span className="badge badge-warn">Draft</span> : r.cost.complete ? <span className="badge badge-ok">Costed</span> : <span className="badge badge-warn">{r.cost.issues.length} to fix</span>}</td>
        </tr>
      ))}</tbody>
    </table>
  </div>
);
}

export default async function RecipesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: recipes }, costing, { count: pendingImports }] = await Promise.all([
    fetchAllData((a, b) => supabase.from('recipes').select('id, name, is_prep, yield_qty, yield_unit, category, status, source').eq('org_id', ws.org.id).eq('is_plate', false).order('name').order('id').range(a, b)),
    loadCosting(supabase, ws.org.id, today()),
    supabase.from('recipe_imports').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).in('status', ['queued', 'processing']),
  ]);
  const memo = new Map();
  const q = (sp.q ?? '').trim().toLowerCase();
  const list = (recipes ?? []).filter((r) => !q || r.name.toLowerCase().includes(q));
  const drafts = list.filter((r) => r.status === 'draft');
  const rows = (rs: typeof list) => rs.map((r) => {
    const c = costRecipe(r.id, costing.ctx, [], memo);
    return { ...r, cost: c };
  });


  return (
    <div className="page wide">
      {sp.notice === 'deleted' && <p className="notice">Recipe deleted.</p>}
      <header className="page-head row">
        <div>
          <p className="eyebrow">Kitchen</p>
          <h1 className="h3">Recipes</h1>
          <p className="muted small">Costs use each ingredient’s latest approved invoice price. “+” means some lines can’t be costed yet, so the real cost is higher.</p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-ghost" href="/recipes/import">Import from photos / PDFs</Link>
          <Link className="btn" href="/recipes/new">New recipe</Link>
        </div>
      </header>
      {(pendingImports ?? 0) > 0 && <p className="notice"><Link className="inline-link" href="/recipes/import">{pendingImports} recipe file{pendingImports === 1 ? '' : 's'} being read…</Link></p>}
      <form className="month-filter" action="/recipes">
        <label className="sr-only" htmlFor="q">Search recipes</label>
        <input id="q" name="q" defaultValue={sp.q ?? ''} placeholder="Search recipes" className="search" />
        <button className="btn btn-sm btn-ghost" type="submit">Search</button>
      </form>
      {!list.length ? (
        <section className="empty-panel">
          <h2 className="h4">{q ? 'No recipes match' : 'No recipes yet'}</h2>
          <p className="muted">Type a recipe in, or import a stack of recipe photos or PDFs and let MiseView read them for you to check.</p>
          <p className="head-actions"><Link className="btn" href="/recipes/new">New recipe</Link><Link className="btn btn-ghost" href="/recipes/import">Import recipes</Link></p>
        </section>
      ) : (
        <>
          {drafts.length > 0 && <section><h2 className="h4">Imported drafts to check ({drafts.length})</h2><RecipeTable items={rows(drafts)} /></section>}
          <section>{drafts.length > 0 && <h2 className="h4">Recipes</h2>}<RecipeTable items={rows(list.filter((r) => r.status !== 'draft'))} /></section>
        </>
      )}
    </div>
  );
}
