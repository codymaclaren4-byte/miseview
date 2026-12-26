import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { localToday } from '@/lib/pnl/freeze';
import { loadClaims, LOOK_BACK_DAYS, type SavedClaim } from '@/lib/claims/load';
import { CLAIM_KIND_TEXT, draftCreditEmail, waitingDays } from '@/core/claims';
import { Decimal, parseAmount } from '@/core/decimal';
import { formatDate, formatMoney } from '@/core/format';
import { ClaimsEmailField, ConfirmFoundCredit, CreditReceivedForm, DraftEmail, DropButton, ProblemList, RestoreButton, type ProblemRow } from './CreditControls';

export const metadata: Metadata = { title: 'Supplier credits' };

const sum = (xs: (string | null)[]) => xs.reduce((a, x) => a.plus(parseAmount(x) ?? 0), new Decimal(0));
const invLabel = (n: string | null, d: string | null) => `Invoice ${n ? `#${n}` : ''} ${d ? formatDate(d, { month: 'short', day: 'numeric' }) : ''}`.replace(/\s+/g, ' ').trim();

export default async function CreditsPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const { data: org } = await supabase.from('organizations').select('timezone').eq('id', ws.org.id).single();
  const today = localToday(org?.timezone);
  const data = await loadClaims(supabase, ws.org.id, today);

  const by = (status: SavedClaim['status']) => data.claims.filter((c) => c.status === status);
  const open = by('open'), waiting = by('requested'), credited = by('credited'), dismissed = by('dismissed');
  const year = today.slice(0, 4);
  const recoveredAll = sum(credited.map((c) => c.creditedAmount));
  const recoveredYear = sum(credited.filter((c) => (c.resolvedAt ?? '').startsWith(year)).map((c) => c.creditedAmount));
  const waitingTotal = sum(waiting.map((c) => c.amount));
  const found = data.problems.reduce((a, p) => a.plus(p.amount), new Decimal(0));
  const overdue = waiting.filter((c) => c.requestedAt && waitingDays(c.requestedAt, today).followUp);

  // Group by supplier (its id when known, else its name) for one email per supplier.
  const supplierOf = (c: { supplierId: string | null; supplierName: string | null }) => c.supplierId ?? `name:${c.supplierName ?? 'Unknown supplier'}`;
  const group = <T,>(xs: T[], k: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of xs) (m.get(k(x)) ?? m.set(k(x), []).get(k(x))!).push(x); return [...m.entries()]; };
  const nameOf = (k: string, fallback: string | null) => (k.startsWith('name:') ? k.slice(5) : data.suppliers.get(k)?.name ?? fallback ?? 'Unknown supplier');
  const emailOf = (k: string) => (k.startsWith('name:') ? null : data.suppliers.get(k)?.claimsEmail ?? null);
  const draft = (k: string, cs: SavedClaim[], followUp = false) => draftCreditEmail({
    restaurant: ws.org.name, supplierName: nameOf(k, cs[0]?.supplierName ?? null), followUp,
    firstAskedOn: followUp ? cs.map((c) => c.requestedAt).filter(Boolean).sort()[0] ?? null : null,
    items: cs.map((c) => ({ invoiceNumber: c.invoiceNumber, invoiceDate: c.invoiceDate, detail: c.detail, amount: parseAmount(c.amount)! })),
  });

  const problemGroups = group(data.problems, (p) => {
    const inv = data.invoices.get(p.invoiceId);
    return inv?.supplierId ?? `name:${p.supplierName ?? 'Unknown supplier'}`;
  });

  return (
    <div className="page wide">
      <header className="page-head">
        <p className="eyebrow">Supplier credits</p>
        <h1 className="h3">Money your suppliers owe you</h1>
        <p className="muted">MiseView checks your approved invoices for billing problems and writes the credit request. You send it from your own
          email, and MiseView watches later invoices for the credit. Nothing is sent to suppliers by MiseView.</p>
      </header>

      <dl className="kpis">
        <div><dt>Recovered</dt><dd className="tnum">{formatMoney(recoveredYear)}<small>this year · {formatMoney(recoveredAll)} in all</small></dd></div>
        <div><dt>Waiting on suppliers</dt><dd className="tnum">{formatMoney(waitingTotal)}<small>{waiting.length} request{waiting.length === 1 ? '' : 's'}{overdue.length ? ` · ${overdue.length} to follow up` : ''}</small></dd></div>
        <div><dt>Worth checking</dt><dd className="tnum">{formatMoney(found)}<small>{data.problems.length} found in the last {LOOK_BACK_DAYS} days</small></dd></div>
      </dl>

      <section aria-labelledby="found-h">
        <h2 id="found-h" className="h4">Worth checking</h2>
        {data.problems.length === 0
          ? <p className="muted">Nothing found on your approved invoices from the last {LOOK_BACK_DAYS} days. MiseView checks every invoice once it’s approved.
            You can also mark items that were short or damaged on delivery from the invoice page.</p>
          : <>
            <p className="muted small">These are things to check, not certainties: a price rise may have been agreed, for example. Untick anything you don’t want to ask about.</p>
            {problemGroups.map(([k, ps]) => (
              <ProblemList key={k} supplier={nameOf(k, ps[0].supplierName)} rows={ps.map((p): ProblemRow => {
                const inv = data.invoices.get(p.invoiceId);
                return { key: p.key, kind: CLAIM_KIND_TEXT[p.kind], title: p.title, detail: p.detail, hint: p.hint, amount: formatMoney(p.amount), invoiceHref: `/invoices/${p.invoiceId}`, invoiceLabel: invLabel(inv?.invoiceNumber ?? null, inv?.invoiceDate ?? null) };
              })} />
            ))}
          </>}
      </section>

      {open.length > 0 && (
        <section aria-labelledby="ready-h">
          <h2 id="ready-h" className="h4">Ready to send</h2>
          {group(open, supplierOf).map(([k, cs]) => {
            const e = draft(k, cs);
            return (
              <div key={k} className="chart-card claim-group">
                <div className="section-row"><h3 className="h5">{nameOf(k, cs[0].supplierName)} · {formatMoney(e.total)}</h3>
                  {!k.startsWith('name:') && <ClaimsEmailField supplierId={k} current={emailOf(k)} />}</div>
                <ul className="claim-list compact">{cs.map((c) => (
                  <li key={c.id}><span><span className="badge badge-neutral">{CLAIM_KIND_TEXT[c.kind]}</span> <Link className="inline-link" href={`/invoices/${c.invoiceId}`}>{invLabel(c.invoiceNumber, c.invoiceDate)}</Link></span>
                    <span className="claim-amt tnum">{formatMoney(c.amount)}</span><DropButton claimId={c.id} why="removed" label="Take out" /></li>
                ))}</ul>
                <DraftEmail subject={e.subject} body={e.body} to={emailOf(k)} claimIds={cs.map((c) => c.id)} />
                <p className="muted small">After you send it, click “I sent it” so MiseView starts watching for the credit.</p>
              </div>
            );
          })}
        </section>
      )}

      {waiting.length > 0 && (
        <section aria-labelledby="wait-h">
          <h2 id="wait-h" className="h4">Waiting on suppliers</h2>
          <div className="table-wrap"><table className="table data-table">
            <thead><tr><th scope="col">Supplier</th><th scope="col">Problem</th><th scope="col" className="num">Asked for</th><th scope="col">Asked</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{waiting.map((c) => {
              const w = c.requestedAt ? waitingDays(c.requestedAt, today) : null;
              const f = data.creditFound.get(c.id);
              return (
                <tr key={c.id}>
                  <td>{nameOf(supplierOf(c), c.supplierName)}</td>
                  <td><span className="badge badge-neutral">{CLAIM_KIND_TEXT[c.kind]}</span> <Link className="inline-link small" href={`/invoices/${c.invoiceId}`}>{invLabel(c.invoiceNumber, c.invoiceDate)}</Link>
                    {f && <ConfirmFoundCredit claimId={c.id} creditInvoiceId={f.invoiceId} creditLineId={f.lineId}
                      label={`A credit of ${formatMoney(f.amount)} is on ${invLabel(f.invoiceNumber, f.invoiceDate).replace(/^Invoice/, "invoice")}.`} />}</td>
                  <td className="num tnum">{formatMoney(c.amount)}</td>
                  <td>{w ? <>{w.days} day{w.days === 1 ? '' : 's'} ago{w.followUp && <> <span className="badge badge-warn">Follow up</span></>}</> : '—'}</td>
                  <td><CreditReceivedForm claimId={c.id} amount={parseAmount(c.amount)!.toFixed(2)} /> · <DropButton claimId={c.id} why="gave_up" label="They won’t credit it" /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          {group(overdue, supplierOf).map(([k, cs]) => {
            const e = draft(k, cs, true);
            return (
              <details key={k} className="chart-card claim-group">
                <summary><strong>Follow-up email to {nameOf(k, cs[0].supplierName)}</strong> · {formatMoney(e.total)} waiting 14+ days</summary>
                <DraftEmail subject={e.subject} body={e.body} to={emailOf(k)} claimIds={cs.map((c) => c.id)} followUp />
              </details>
            );
          })}
        </section>
      )}

      {(credited.length > 0 || dismissed.length > 0) && (
        <section aria-labelledby="hist-h">
          <h2 id="hist-h" className="h4">History</h2>
          {credited.length > 0 && (
            <div className="table-wrap"><table className="table data-table">
              <thead><tr><th scope="col">Credited</th><th scope="col">Supplier</th><th scope="col">Problem</th><th scope="col" className="num">Asked for</th><th scope="col" className="num">Credited</th></tr></thead>
              <tbody>{[...credited].sort((a, b) => (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? '')).map((c) => (
                <tr key={c.id}><td>{formatDate(c.resolvedAt)}</td><td>{nameOf(supplierOf(c), c.supplierName)}</td>
                  <td><span className="badge badge-ok">{CLAIM_KIND_TEXT[c.kind]}</span> <Link className="inline-link small" href={`/invoices/${c.invoiceId}`}>{invLabel(c.invoiceNumber, c.invoiceDate)}</Link></td>
                  <td className="num tnum">{formatMoney(c.amount)}</td><td className="num tnum">{formatMoney(c.creditedAmount)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          {dismissed.length > 0 && (
            <details className="claim-group">
              <summary className="small">Not pursued ({dismissed.length})</summary>
              <ul className="claim-list compact">{dismissed.map((c) => (
                <li key={c.id}><span>{c.note ?? 'Not an error'}: {CLAIM_KIND_TEXT[c.kind].toLowerCase()}, <Link className="inline-link" href={`/invoices/${c.invoiceId}`}>{invLabel(c.invoiceNumber, c.invoiceDate)}</Link></span>
                  <span className="claim-amt tnum">{formatMoney(c.amount)}</span><RestoreButton claimId={c.id} /></li>
              ))}</ul>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
