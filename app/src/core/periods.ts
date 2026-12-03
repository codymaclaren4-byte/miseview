// Week, month and year to date: date ranges and what's left after food cost. Pure, decimal math only.
import { Decimal } from './decimal';
import { countsInFoodCost } from './categories';
import { weekStart } from './costing';

type D = Decimal;

export type ToDatePeriod = { key: 'week' | 'month' | 'year'; label: string; from: string; to: string };

/** This week (by the restaurant's own week start), this month and this year, each up to and including `today`. */
export function toDatePeriods(today: string, weekStartsOn: number): ToDatePeriod[] {
  return [
    { key: 'week' as const, label: 'Week to date', from: weekStart(today, weekStartsOn) },
    { key: 'month' as const, label: 'Month to date', from: `${today.slice(0, 7)}-01` },
    { key: 'year' as const, label: 'Year to date', from: `${today.slice(0, 4)}-01-01` },
  ].map((p) => ({ ...p, to: today }));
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
