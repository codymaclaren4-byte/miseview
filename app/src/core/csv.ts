// Sales export parsing for any POS: CSV reading, column detection, value parsing.
// Pure functions (used in the browser for the preview and again on the server to import).
import { Decimal, parseAmount, type Decimal as D } from './decimal';

/** RFC 4180 CSV parser with delimiter detection (comma, semicolon, tab). Handles quotes, escaped quotes and newlines in quotes. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n/) === -1 ? src.length : src.search(/\r?\n/));
  const counts = { ',': 0, ';': 0, '\t': 0 } as Record<string, number>;
  let inQ = false;
  for (const ch of firstLine) { if (ch === '"') inQ = !inQ; else if (!inQ && ch in counts) counts[ch]++; }
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') { quoted = true; continue; }
    if (c === delim) { row.push(field); field = ''; continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

export type ColumnRole = 'date' | 'item' | 'quantity' | 'net_sales';
export type Mapping = { date: number | null; item: number | null; quantity: number | null; net_sales: number | null; headerRow: number };

const SYNONYMS: Record<ColumnRole, string[]> = {
  date: ['business date', 'sale date', 'order date', 'transaction date', 'date', 'day', 'closed at', 'created at', 'time', 'datetime'],
  item: ['item name', 'menu item', 'item', 'product name', 'product', 'name', 'description', 'menu item name'],
  quantity: ['items sold', 'quantity sold', 'qty sold', 'units sold', 'item qty', 'quantity', 'qty', 'count', 'sold', '# sold', 'number sold'],
  net_sales: ['net sales', 'net amount', 'net revenue', 'net', 'item net sales', 'sales', 'amount', 'gross sales', 'total sales', 'total'],
};
const norm = (h: string) => h.toLowerCase().replace(/[_\-()$]/g, ' ').replace(/\s+/g, ' ').trim();

/** Finds the header row (within the first 10 rows) and guesses which column is which. People confirm it. */
export function detectMapping(rows: string[][]): Mapping {
  let best: Mapping = { date: null, item: null, quantity: null, net_sales: null, headerRow: 0 };
  let bestScore = -1;
  for (let h = 0; h < Math.min(10, rows.length); h++) {
    const headers = rows[h].map(norm);
    const m: Mapping = { date: null, item: null, quantity: null, net_sales: null, headerRow: h };
    let score = 0;
    for (const role of Object.keys(SYNONYMS) as ColumnRole[]) {
      for (const [rank, syn] of SYNONYMS[role].entries()) {
        const taken = [m.date, m.item, m.quantity, m.net_sales];
        const idx = headers.findIndex((x, i) => x === syn && !taken.includes(i));
        if (idx >= 0) { m[role] = idx; score += 10 - Math.min(rank, 9); break; }
      }
    }
    if (score > bestScore) { bestScore = score; best = m; }
  }
  return best;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
function valid(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null;
}

export type DateOrder = 'mdy' | 'dmy';
export type DateOptions = { order?: DateOrder; timeZone?: string | null };

/** Slash/dot/dash dates with the day or month first ("05/11/2026", "05.11.2026"). */
const DMY_LIKE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:[\s,T].*)?$/;

/** Local calendar date of an instant in a time zone (YYYY-MM-DD). */
function dateIn(instant: Date, timeZone: string): string | null {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant); } catch { return null; }
}

/**
 * Date as printed -> YYYY-MM-DD.
 * - Slash dates: month-first ("mdy", US) unless told day-first ("dmy").
 * - Timestamps with a time zone (…Z or …-05:00) are converted to the restaurant's local date, so late-night sales
 *   stay on the right day. Timestamps without a zone keep their printed date.
 */
export function parseSaleDate(raw: string, opts: DateOptions = {}): string | null {
  const s = raw.trim();
  const zoned = /^\d{4}-\d{2}-\d{2}[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  if (zoned && opts.timeZone) {
    const t = new Date(s.replace(' ', 'T').replace(/\s/g, '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (!Number.isNaN(t.getTime())) return dateIn(t, opts.timeZone);
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = DMY_LIKE.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return opts.order === 'dmy' ? valid(y, +m[2], +m[1]) : valid(y, +m[1], +m[2]);
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})(?:[\s,].*)?$/.exec(s);
  if (m && MONTHS[m[1].slice(0, 4).toLowerCase()] !== undefined) return valid(+m[3], MONTHS[m[1].slice(0, 4).toLowerCase()], +m[2]);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()] !== undefined) return valid(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  return null;
}

const TOTAL_ROW = /^(grand\s+)?totals?$|^sub\s?totals?$|^all items$/i;

export type SaleRow = { date: string | null; item: string; quantity: D; netSales: D };
export type ParseResult = {
  rows: SaleRow[];
  skipped: { line: number; reason: string }[];
  totalNet: D;
  dateRange: { from: string; to: string } | null;
};

/**
 * Which way round the dates in a column are. A first number over 12 means day-first; a second number over 12
 * means month-first. If the column never tells (all numbers 12 or under), the restaurant's region decides and
 * the result says it was a judgment so the person can confirm it.
 */
export function detectDateOrder(values: string[], fallback: DateOrder): { order: DateOrder; certain: boolean } {
  let dayFirst = false, monthFirst = false;
  for (const v of values) {
    const m = DMY_LIKE.exec(v.trim());
    if (!m) continue;
    if (+m[1] > 12) dayFirst = true;
    if (+m[2] > 12) monthFirst = true;
  }
  if (dayFirst && !monthFirst) return { order: 'dmy', certain: true };
  if (monthFirst && !dayFirst) return { order: 'mdy', certain: true };
  return { order: fallback, certain: false };
}

/** Day/month order a restaurant's region normally uses (US and Canada month-first; most others day-first). */
export const regionDateOrder = (timeZone?: string | null): DateOrder =>
  !timeZone || /^America\//.test(timeZone) || /^US\//.test(timeZone) || timeZone === 'Pacific/Honolulu' ? 'mdy' : 'dmy';

/** Applies a mapping to CSV rows. Rows with unreadable numbers are skipped and reported, never guessed. */
export function extractSales(rows: string[][], m: Mapping, opts: DateOptions = {}): ParseResult {
  const out: SaleRow[] = [];
  const skipped: { line: number; reason: string }[] = [];
  let total = new Decimal(0);
  let from: string | null = null;
  let to: string | null = null;
  for (let i = m.headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const item = m.item === null ? '' : (r[m.item] ?? '').trim();
    // Report totals appear with "Total" in any column (often the first).
    if (r.some((cell) => TOTAL_ROW.test(cell.trim()))) { skipped.push({ line, reason: 'Total row' }); continue; }
    if (!item) { skipped.push({ line, reason: 'No item name' }); continue; }
    const qty = m.quantity === null ? null : parseAmount((r[m.quantity] ?? '').replace(/\s/g, ''));
    const net = m.net_sales === null ? null : parseAmount((r[m.net_sales] ?? '').replace(/\s/g, ''));
    if (qty === null) { skipped.push({ line, reason: `Quantity not a number (“${r[m.quantity ?? 0] ?? ''}”)` }); continue; }
    if (net === null) { skipped.push({ line, reason: `Net sales not a number (“${r[m.net_sales ?? 0] ?? ''}”)` }); continue; }
    let date: string | null = null;
    if (m.date !== null) {
      date = parseSaleDate(r[m.date] ?? '', opts);
      if (!date) { skipped.push({ line, reason: `Date not recognized (“${r[m.date] ?? ''}”)` }); continue; }
      if (!from || date < from) from = date;
      if (!to || date > to) to = date;
    }
    out.push({ date, item: item.slice(0, 200), quantity: qty, netSales: net });
    total = total.plus(net);
  }
  return { rows: out, skipped, totalNet: total, dateRange: from && to ? { from, to } : null };
}

/** Matching key: case, accents and punctuation ignored; letters of any language kept ("Phở" = "pho", "宫保鸡丁"). */
export const itemKeyOf = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 200);
