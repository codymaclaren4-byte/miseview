import type { WeekData } from './week';

/**
 * A saved week as stored in pnl_weeks, ready to show. Only fixes how unknown values are shown (no numbers change):
 * weeks saved before 2026-12-26 with no approved invoices stored food cost as "0" (purchases unknown, not $0).
 */
export function readWeekData(raw: unknown): WeekData {
  const d = raw as WeekData;
  return d.invoiceCount === 0 && d.actualPct !== null ? { ...d, actualPct: null } : d;
}
