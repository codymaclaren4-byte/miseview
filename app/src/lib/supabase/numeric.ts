// Postgres numeric <-> app decimals.
//
// Writes: we send exact decimal strings ("12.3400"). PostgREST accepts strings for numeric
// columns; the generated types say `number`, so this is the one place we bridge that.
//
// Reads: PostgREST returns numeric as JSON numbers. Every money/quantity column in our schema
// has at most 14 significant digits (numeric(14,4), numeric(14,2), numeric(12,4)), and any
// decimal with <= 15 significant digits round-trips exactly through a JS number and String().
// parseAmount() converts with String(), so no floating-point error is introduced.
// Keep new numeric columns at <= 15 significant digits, or select them as ::text.
import { toDb, type Decimal } from '@/core/decimal';

export const dbNum = (d: Decimal | null, places: number) => toDb(d, places) as unknown as number | null;
export const numStr = (v: number | string | null | undefined): string | null => (v === null || v === undefined ? null : String(v));
