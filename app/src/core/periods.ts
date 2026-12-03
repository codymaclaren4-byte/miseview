// Week, month, year to date and all time: date ranges, what's left after food cost, and labeled estimates for days
// before a restaurant's first invoice or sales. Pure, decimal math only.
import { Decimal } from './decimal';
import { countsInFoodCost } from './categories';
import { addDays, weekStart } from './costing';

type D = Decimal;

export type ToDatePeriod = { key: 'week' | 'month' | 'year' | 'all'; label: string; from: string; to: string };

/**
 * This week (by the restaurant's own week start), this month, this year and (when `allFrom` is passed) all time, each up
 * to and including `today`. All time starts at `allFrom`: the opening date, or the first invoice or sale without one.
 */
export function toDatePeriods(today: string, weekStartsOn: number, allFrom?: string | null): ToDatePeriod[] {
  const list: Omit<ToDatePeriod, 'to'>[] = [
    { key: 'week', label: 'Week to date', from: weekStart(today, weekStartsOn) },
    { key: 'month', label: 'Month to date', from: `${today.slice(0, 7)}-01` },
    { key: 'year', label: 'Year to date', from: `${today.slice(0, 4)}-01-01` },
  ];
  if (allFrom !== undefined) list.push({ key: 'all', label: 'All time', from: allFrom && allFrom < today ? allFrom : today });
  return list.map((p) => ({ ...p, to: today }));
}

/** Days from `from` to `to`, both included (0 when `to` is before `from`). */
export function daysIncl(from: string, to: string): number {
  const ms = Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000) + 1);
}

/** Least history the average needs before it fills in missing days (a week or two would swing it wildly). */
export const MIN_HISTORY_DAYS = 28;

export type Fill = { from: string; to: string; days: number; perDay: D; basedOn: { from: string; to: string } };
export type Filled = { value: D | null; fill: Fill | null; tooShort: boolean };

/**
 * Fills the days of a period before the restaurant's first invoice (or first sale) at its average per day since then.
 * Never before the opening date, never on or after the first real data, and only with MIN_HISTORY_DAYS of history.
 * `actual` is what the real data says for the period (null = none); `historyTotal` is the real total from `first` to
 * `today`. `fill` says which days were estimated and at what rate, so the page can label it. Real data is never changed.
 */
export function fillBeforeFirst(input: {
  actual: D | null; period: { from: string; to: string }; openedOn: string | null;
  first: string | null; historyTotal: D | null; today: string;
}): Filled {
  const { actual, period, openedOn, first, historyTotal, today } = input;
  if (!first || !historyTotal) return { value: actual, fill: null, tooShort: false };
  const from = openedOn && openedOn > period.from ? openedOn : period.from;
  const lastMissing = addDays(first, -1);
  const to = lastMissing < period.to ? lastMissing : period.to;
  const days = daysIncl(from, to);
  if (days === 0) return { value: actual, fill: null, tooShort: false };
  const historyDays = daysIncl(first, today);
  if (historyDays < MIN_HISTORY_DAYS) return { value: actual, fill: null, tooShort: true };
  const perDay = historyTotal.dividedBy(historyDays);
  return { value: (actual ?? new Decimal(0)).plus(perDay.times(days)), fill: { from, to, days, perDay, basedOn: { from: first, to: today } }, tooShort: false };
}

export type Estimated = ToDateResult & { salesFill: Fill | null; costFill: Fill | null; tooShort: boolean };

/** A period's numbers with missing early days filled in (labeled); left and % follow from the filled numbers. */
export function withEstimates(r: ToDateResult, period: { from: string; to: string }, ctx: {
  openedOn: string | null; today: string;
  firstInvoice: string | null; costHistory: D | null; firstSale: string | null; salesHistory: D | null;
}): Estimated {
  const cost = fillBeforeFirst({ actual: r.foodCost, period, openedOn: ctx.openedOn, first: ctx.firstInvoice, historyTotal: ctx.costHistory, today: ctx.today });
  const sales = fillBeforeFirst({ actual: r.sales, period, openedOn: ctx.openedOn, first: ctx.firstSale, historyTotal: ctx.salesHistory, today: ctx.today });
  const foodCost = cost.value;
  const s = sales.value;
  return {
    ...r, foodCost, sales: s, costFill: cost.fill, salesFill: sales.fill, tooShort: cost.tooShort || sales.tooShort,
    left: s && foodCost ? s.minus(foodCost) : null,
    pct: s && foodCost && s.greaterThan(0) ? foodCost.dividedBy(s).times(100) : null,
  };
}

export type ToDateResult = { sales: D | null; foodCost: D | null; left: D | null; pct: D | null; invoices: number };

/**
 * Same rules as the monthly table: food cost = food purchases on approved invoices (credits included) less stock sold
 * or moved out at cost, null when no invoice was approved in the period (no invoices isn't $0 spent); sales = food
 * sales only (bar and gift cards excluded), null when none were imported (never $0).
 */
export function toDateResult(input: {
  categoryRows: { group_kind: string; group_key: string; amount: unknown; invoice_count?: number }[];
  salesRows: { food_sales: unknown; line_count: number }[];
  stockOutFood: D;
}): ToDateResult {
  const zero = new Decimal(0);
  const purchases = input.categoryRows
    .filter((r) => r.group_kind === 'category' && countsInFoodCost(r.group_key))
    .reduce((a, r) => a.plus(new Decimal(String(r.amount ?? 0))), zero);
  const invoices = input.categoryRows.filter((r) => r.group_kind === 'total').reduce((n, r) => n + (r.invoice_count ?? 0), 0);
  const foodCost = invoices > 0 ? purchases.minus(input.stockOutFood) : null;
  const lines = input.salesRows.reduce((n, r) => n + r.line_count, 0);
  const sales = lines > 0 ? input.salesRows.reduce((a, r) => a.plus(new Decimal(String(r.food_sales ?? 0))), zero) : null;
  return {
    sales, foodCost, invoices,
    left: sales && foodCost ? sales.minus(foodCost) : null,
    pct: sales && foodCost && sales.greaterThan(0) ? foodCost.dividedBy(sales).times(100) : null,
  };
}
