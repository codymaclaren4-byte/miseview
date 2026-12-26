import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { formatDate, formatMoney, formatPct, formatQty } from '@/core/format';
import { unitCost, INVOICE_FLAG_TEXT, LINE_FLAG_TEXT, type InvoiceFlag, type LineFlag } from '@/core/invoice';
import { toLineInput } from '@/lib/invoices/process';
import { numStr } from '@/lib/supabase/numeric';
import { categoryLabel, checkCategory, isNonFood } from '@/core/categories';
import { Decimal, parseAmount } from '@/core/decimal';
import { StatusBadge } from '../status';
import { QueuePoller } from '../QueuePoller';
import { AddLineForm } from './AddLineForm';
import { HeaderForm } from './HeaderForm';
import { LineRow, type LineView } from './LineRow';
import { jumpFor, lastPrices } from '@/lib/invoices/price-jumps';
import { InvoiceActions } from './InvoiceActions';
import { ShortButton } from '../../credits/CreditControls';
import { problemsForInvoice } from '@/lib/claims/load';
import { CLAIM_KIND_TEXT } from '@/core/claims';
import { invoiceImpact } from '@/lib/insights/invoice-impact';
import { ingredientPrices } from '@/core/display';

export const metadata: Metadata = { title: 'Invoice' };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ws = await requireWorkspace();
  const supabase = await createClient();
  const { data: inv } = await supabase.from('invoices')
    .select('*, locations(name), duplicate:duplicate_of(id, supplier_name, invoice_number)')
    .eq('id', id).maybeSingle();
  if (!inv) notFound();

  const [{ data: lines }, { data: files }] = await Promise.all([
    supabase.from('invoice_lines').select('*').eq('invoice_id', id).order('position'),
    supabase.from('invoice_files').select('storage_path, content_type, pages, position').eq('invoice_id', id).order('position'),
  ]);
  const { data: signed } = files?.length
    ? await supabase.storage.from('invoices').createSignedUrls(files.map((f) => f.storage_path), 600)
    : { data: [] };

  // Last price paid for each linked ingredient on another approved invoice, to catch typos before they set prices.
  const canSeeImpact = (ws.org.role === 'owner' || ws.org.role === 'manager') && (inv.status === 'needs_review' || inv.status === 'approved');
  const [lastPrice, impact] = await Promise.all([
    lastPrices(supabase as never, id, lines ?? []),
    // What this invoice's price changes mean a month at current sales (owners/managers: it's based on sales).
    canSeeImpact ? invoiceImpact(supabase, ws.org.id, id, inv.invoice_date) : Promise.resolve(null),
  ]);
  // Supplier credits: billing problems found on this approved invoice, and what's already been asked for.
  const canClaim = inv.status === 'approved' && ws.org.role !== 'employee' && !!inv.invoice_date;
  const [problems, { data: claimsHere }] = canClaim
    ? await Promise.all([
      problemsForInvoice(supabase, ws.org.id, id, inv.invoice_date!),
      supabase.from('supplier_claims').select('id, kind, amount::text, status, invoice_line_id').eq('invoice_id', id).neq('status', 'dismissed'),
    ])
    : [[], { data: [] }];
  const claimedLines = new Set((claimsHere ?? []).filter((c) => c.kind === 'short' || c.kind === 'damaged').map((c) => c.invoice_line_id));
  const jumpText = (l: NonNullable<typeof lines>[number]) => {
    const j = jumpFor(l, lastPrice);
    if (!j) return [];
    const prev = j.prev;
    const times = j.times.greaterThanOrEqualTo(10) ? j.times.toFixed(0) : j.times.toFixed(1);
    return [`This works out to ${times}× ${j.direction === 'up' ? 'more' : 'less'} than the last price paid for ${prev.name}${prev.date ? ` (${formatDate(prev.date)}${prev.supplier ? `, ${prev.supplier}` : ''})` : ''}. Check for a typo in the price, the wrong unit, or the pack size.`];
  };

  const editable = inv.status === 'needs_review';
  const working = inv.status === 'queued' || inv.status === 'processing';
  const lineViews: LineView[] = (lines ?? []).map((l) => {
    const uc = unitCost(toLineInput(l));
    return {
      id: l.id, updated_at: l.updated_at, kind: l.kind as LineView['kind'], description: l.description, item_code: l.item_code,
      quantity: numStr(l.quantity), quantity_unit: l.quantity_unit, unit_price: numStr(l.unit_price), line_total: numStr(l.line_total),
      pack_text: l.pack_text, pack_count: numStr(l.pack_count), pack_size: numStr(l.pack_size), pack_unit: l.pack_unit,
      catch_weight: l.catch_weight, confidence: l.confidence, edited: l.edited, category: l.category,
      flags: [
        ...(l.flags as LineFlag[]).map((f) => LINE_FLAG_TEXT[f] ?? f),
        ...jumpText(l),
        ...(checkCategory(l.description, l.category, l.kind) === 'looks_like_food'
          ? [`This looks like food but is in “${categoryLabel(l.category)}”, so it isn’t counted in food cost. ${inv.status === 'approved' ? 'Reopen the invoice and edit' : 'Edit'} the line to pick the right category.`]
          : []),
      ],
      looksLikeFood: checkCategory(l.description, l.category, l.kind) === 'looks_like_food',
      unit_cost: uc ? `${formatMoney(uc.cost, inv.currency, uc.cost.abs().lessThan(1) ? 4 : 2)} / ${uc.unit}` : null,
      display: {
        quantity: formatQty(l.quantity), unit_price: formatMoney(l.unit_price, inv.currency, 2), line_total: formatMoney(l.line_total, inv.currency),
      },
    };
  });
  const flaggedLines = lineViews.filter((l) => l.flags.length).length;
  const nonFoodLines = (lines ?? []).filter((l) => (l.kind === 'product' || l.kind === 'credit') && isNonFood(l.category)
    && checkCategory(l.description, l.category, l.kind) === null);
  const nonFoodTotal = nonFoodLines.reduce((a, l) => a.plus(parseAmount(l.line_total) ?? 0), new Decimal(0));
  const invoiceFlags = (inv.flags as InvoiceFlag[]);
  const warningCount = invoiceFlags.length + flaggedLines;
  const dup = inv.duplicate as { id: string; supplier_name: string | null; invoice_number: string | null } | null;

  return (
    <div className="page wide">
      {working && <QueuePoller intervalMs={3000} />}
      <p className="crumbs"><Link href="/invoices" className="inline-link">Invoices</Link></p>
      <header className="page-head row">
        <div>
          <p className="eyebrow">{inv.locations?.name ?? 'Invoice'}</p>
          <h1 className="h3">{inv.supplier_name || 'Invoice'}{inv.invoice_number ? ` · #${inv.invoice_number}` : ''}</h1>
          <p className="muted small">
            Uploaded {formatDate(inv.created_at)} · {inv.page_count ?? 0} page{inv.page_count === 1 ? '' : 's'}
            {inv.approved_at ? ` · Approved ${formatDate(inv.approved_at)}` : ''}
          </p>
        </div>
        <StatusBadge status={inv.status} />
      </header>

      {working && (
        <section className="empty-panel" aria-live="polite">
          <h2 className="h4">Reading your invoice…</h2>
          <p className="muted">{inv.attempts > 0 && inv.status === 'queued' ? 'The reading service was busy, so MiseView will try again automatically in a moment.' : 'This usually takes under a minute. You can leave this page; it will be waiting under Invoices.'}</p>
        </section>
      )}
      {(inv.status === 'failed' || inv.status === 'rejected') && (
        <section className="empty-panel bad">
          <h2 className="h4">{inv.status === 'rejected' ? 'This doesn’t look like an invoice or receipt' : 'We couldn’t read this invoice'}</h2>
          <p className="muted">{inv.error || 'Please try again with a clearer photo or the original PDF.'}</p>
        </section>
      )}

      {(editable || inv.status === 'approved') && (
        <>
          {invoiceFlags.length > 0 && (
            <ul className="flag-list" aria-label="Things to check">
              {invoiceFlags.map((f) => (
                <li key={f}>
                  {INVOICE_FLAG_TEXT[f] ?? f}
                  {f === 'possible_duplicate' && dup ? <> (<Link className="inline-link" href={`/invoices/${dup.id}`}>see the other invoice</Link>)</> : null}
                </li>
              ))}
            </ul>
          )}
          <HeaderForm
            invoiceId={inv.id}
            editable={editable}
            values={{
              supplier_name: inv.supplier_name ?? '', invoice_number: inv.invoice_number ?? '', invoice_date: inv.invoice_date ?? '',
              subtotal: numStr(inv.subtotal) ?? '', tax: numStr(inv.tax) ?? '', total: numStr(inv.total) ?? '',
            }}
            display={{ invoice_date: formatDate(inv.invoice_date), subtotal: formatMoney(inv.subtotal, inv.currency), tax: formatMoney(inv.tax, inv.currency), total: formatMoney(inv.total, inv.currency) }}
          />

          {impact && (
            <section className="chart-card recap-card" aria-labelledby="imp-h">
              <h2 id="imp-h" className="h4">What this invoice’s prices mean</h2>
              {impact.items.length > 0 && (
                <p>At what you sold in the last 4 weeks, the price changes on this invoice {impact.total.isNegative() ? 'save' : 'add'} about <strong className="tnum">{formatMoney(impact.total.abs(), 'USD', 0)} a month</strong> {impact.total.isNegative() ? 'on' : 'to'} your food cost.</p>
              )}
              {impact.items.length > 0 && (
                <ul className="plain-list">{impact.items.slice(0, 6).map((i) => (
                  <li key={i.ingredientId}>
                    <Link className="inline-link" href={`/ingredients/${i.ingredientId}`}>{i.name}</Link>{' '}
                    <span className={`tnum ${i.changePct.isNegative() ? 'pct-good' : 'pct-bad'}`}>{i.changePct.isNegative() ? '−' : '+'}{formatPct(i.changePct.abs())}</span>{' '}
                    <span className="muted small">({ingredientPrices(i.before, i.dimension)[0]?.text} → {ingredientPrices(i.after, i.dimension)[0]?.text})</span>{' '}
                    · <span className="tnum">{i.monthly.isNegative() ? '−' : '+'}{formatMoney(i.monthly.abs(), 'USD', 0)} a month</span>
                  </li>
                ))}</ul>
              )}
              {impact.unused.length > 0 && <p className="muted small">Price changed, but not used in any dish you sold lately: {impact.unused.slice(0, 6).join(', ')}{impact.unused.length > 6 ? '…' : ''}.</p>}
              <p className="muted small">Compared with what you paid before {formatDate(impact.since)}. Uses your recipes and the last 4 weeks of sales; the same number of dishes is assumed.</p>
            </section>
          )}

          {canClaim && (
            <section className="chart-card" aria-labelledby="cr-h">
              <div className="section-row"><h2 id="cr-h" className="h4">Supplier credits</h2><Link className="inline-link small" href="/credits">All supplier credits</Link></div>
              {problems.length > 0
                ? <><p>Worth checking on this invoice: <strong className="tnum">{formatMoney(problems.reduce((a, x) => a.plus(x.amount), new Decimal(0)))}</strong>.</p>
                  <ul className="plain-list">{problems.map((x) => <li key={x.key}><span className="badge badge-warn">{CLAIM_KIND_TEXT[x.kind]}</span> {x.title} · <span className="tnum">{formatMoney(x.amount)}</span></li>)}</ul>
                  <p className="small"><Link className="btn btn-sm" href="/credits">Review and ask for a credit</Link></p></>
                : <p className="muted small">No billing problems found on this invoice.</p>}
              {(claimsHere ?? []).length > 0 && <p className="muted small">Already asked about on this invoice: {(claimsHere ?? []).map((c) => `${CLAIM_KIND_TEXT[c.kind as keyof typeof CLAIM_KIND_TEXT].toLowerCase()} (${formatMoney(c.amount)}, ${c.status === 'open' ? 'ready to send' : c.status === 'requested' ? 'waiting' : 'credited'})`).join('; ')}.</p>}
              <details>
                <summary className="small">Something short or damaged on delivery?</summary>
                <ul className="claim-list compact">{(lines ?? []).filter((l) => l.kind === 'product' && l.unit_price !== null && Number(l.unit_price) > 0 && !claimedLines.has(l.id)).map((l) => (
                  <li key={l.id}><span>{l.description}</span><span className="muted small tnum">{l.quantity ?? ''} {l.quantity_unit ?? ''}</span><ShortButton lineId={l.id} unit={l.quantity_unit} /></li>
                ))}</ul>
              </details>
            </section>
          )}

          <section aria-labelledby="lines-h" className="lines">
            <div className="section-row">
              <h2 id="lines-h" className="h4">Line items <span className="muted">({lineViews.length})</span></h2>
              {flaggedLines > 0 && <span className="muted small">{flaggedLines} line{flaggedLines === 1 ? '' : 's'} to check</span>}
            </div>
            {nonFoodLines.length > 0 && (
              <p className="non-food-note">
                <strong>{nonFoodLines.length} non-food item{nonFoodLines.length === 1 ? '' : 's'}</strong> ({formatMoney(nonFoodTotal, inv.currency)}), highlighted below:
                {' '}{nonFoodLines.slice(0, 3).map((l) => l.description).join(', ')}{nonFoodLines.length > 3 ? ', …' : ''}.
                {' '}These are kept out of your food cost. If one is actually food, {editable ? 'edit it and change its category' : 'reopen the invoice and change its category'}.
              </p>
            )}
            <div className="table-wrap">
              <table className="table lines-table">
                <thead>
                  <tr>
                    <th scope="col">Item</th><th scope="col" className="num">Qty</th><th scope="col">Pack</th>
                    <th scope="col" className="num">Price</th><th scope="col" className="num">Total</th><th scope="col" className="num">Unit cost</th><th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {lineViews.map((l) => <LineRow key={l.id} line={l} invoiceId={inv.id} editable={editable} />)}
                </tbody>
              </table>
            </div>
            {editable && <AddLineForm invoiceId={inv.id} />}
            <p className="fine">Unit cost is calculated by MiseView from the printed price and pack size, not by AI. Lines you change are marked “edited”.</p>
          </section>
        </>
      )}

      <InvoiceActions
        invoiceId={inv.id}
        status={inv.status}
        warningCount={warningCount}
        canDelete={ws.org.role === 'owner' || ws.org.role === 'manager'}
        canReopen={ws.org.role === 'owner' || ws.org.role === 'manager'}
      />

      {signed && signed.length > 0 && (
        <section aria-labelledby="files-h" className="files">
          <h2 id="files-h" className="h4">Original {signed.length > 1 ? 'pages' : 'file'}</h2>
          <div className="file-grid">
            {signed.map((s, i) => s.signedUrl && (
              files![i].content_type === 'application/pdf' ? (
                <a key={i} className="file-tile pdf" href={s.signedUrl} target="_blank" rel="noopener noreferrer">PDF · {files![i].pages} page{files![i].pages === 1 ? '' : 's'} · Open</a>
              ) : (
                <a key={i} className="file-tile" href={s.signedUrl} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage */}
                  <img src={s.signedUrl} alt={`Invoice page ${i + 1}`} loading="lazy" />
                </a>
              )
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
