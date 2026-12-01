import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { fetchAllData } from '@/lib/supabase/paging';
import { fetchAll } from '@/lib/supabase/paging';
import { bestMatches, suggestDimension, suggestName } from '@/core/matching';
import { unitCost } from '@/core/invoice';
import { formatMoney, formatDate } from '@/core/format';
import { toLineInput } from '@/lib/invoices/process-helpers';
import { itemKey } from '@/lib/ingredients/link';
import { MatchRow, type MatchGroup } from './MatchRow';

export const metadata: Metadata = { title: 'Match purchases' };

export default async function MatchPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const [lines, { data: ingredients }] = await Promise.all([
    fetchAll((a, b) => supabase.from('invoice_lines')
      .select('id, description, item_code, kind, quantity, unit_price, line_total, pack_text, pack_count, pack_size, pack_unit, quantity_unit, catch_weight, confidence, category, invoices!inner(id, status, supplier_id, supplier_name, invoice_date)')
      .eq('org_id', ws.org.id).eq('kind', 'product').neq('category', 'equipment').is('ingredient_id', null)
      .in('invoices.status', ['needs_review', 'approved']).order('id').range(a, b)),
    fetchAllData((a, b) => supabase.from('ingredients').select('id, name, dimension').eq('org_id', ws.org.id).eq('archived', false).order('name').order('id').range(a, b)),
  ]);

  const groups = new Map<string, MatchGroup>();
  for (const l of lines) {
    const inv = l.invoices as unknown as { id: string; status: string; supplier_id: string | null; supplier_name: string | null; invoice_date: string | null };
    const key = itemKey({ id: inv.supplier_id, name: inv.supplier_name }, l);
    const uc = unitCost(toLineInput(l));
    const g = groups.get(key) ?? {
      key, description: l.description, supplier: inv.supplier_name ?? 'Unknown supplier', lineIds: [], lastDate: null as string | null,
      lastPrice: null as string | null, packText: l.pack_text, unitCostText: null as string | null, packUnclear: false,
      suggestedName: suggestName(l.description), suggestedDimension: suggestDimension(l.pack_unit, l.quantity_unit) ?? 'mass',
      suggestedCategory: l.category, suggestions: bestMatches(l.description, ingredients ?? []).map((m) => ({ id: m.ingredient.id, name: m.ingredient.name, score: m.score })),
    };
    g.lineIds.push(l.id);
    if (!g.lastDate || (inv.invoice_date && inv.invoice_date > g.lastDate)) {
      g.lastDate = inv.invoice_date;
      g.lastPrice = `${formatMoney(l.unit_price, 'USD')}${l.quantity_unit ? ` / ${l.quantity_unit}` : ''}`;
      g.unitCostText = uc ? `${formatMoney(uc.cost, 'USD', uc.cost.abs().lessThan(1) ? 4 : 2)} / ${uc.unit}` : null;
      g.packUnclear = !uc;
      g.packText = l.pack_text;
    }
    groups.set(key, g);
  }
  const list = [...groups.values()].sort((a, b) => b.lineIds.length - a.lineIds.length || a.description.localeCompare(b.description));

  return (
    <div className="page wide">
      <p className="crumbs"><Link href="/ingredients" className="inline-link">Ingredients</Link></p>
      <header className="page-head">
        <p className="eyebrow">Kitchen</p>
        <h1 className="h3">Match purchases to ingredients</h1>
        <p className="muted">Link each item you buy to an ingredient once. MiseView remembers the match for that supplier, so future invoices link automatically. Different products (e.g. two cheeses) should stay separate ingredients.</p>
      </header>
      {!list.length ? (
        <section className="empty-panel">
          <h2 className="h4">Everything is matched</h2>
          <p className="muted">New items will appear here when you upload invoices with products MiseView hasn’t seen before.</p>
          <p><Link className="inline-link" href="/ingredients">Back to ingredients</Link></p>
        </section>
      ) : (
        <ul className="match-list">
          {list.map((g) => <MatchRow key={g.key} group={{ ...g, lastDate: g.lastDate ? formatDate(g.lastDate) : null }} ingredients={(ingredients ?? []).map((i) => ({ id: i.id, name: i.name }))} />)}
        </ul>
      )}
    </div>
  );
}
