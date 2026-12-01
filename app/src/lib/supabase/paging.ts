// The database API returns at most 1,000 rows per request (Supabase max_rows), whatever .limit() asks for,
// and says nothing when it cuts a result short. Any query whose result can grow with a restaurant's data
// must page through it with fetchAll. Queries must have a stable order (e.g. .order('id')) for paging to be exact.

export const PAGE_SIZE = 1000;
/** Hard stop so a runaway query can't loop forever (200k rows). */
export const MAX_ROWS = 200_000;

export class PagingError extends Error {}

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>;

/**
 * Fetches every row: `page(from, to)` must return the query with `.range(from, to)` applied.
 * Throws on any error or if the hard stop is reached, so a partial result is never used as if it were complete.
 */
export async function fetchAll<T>(page: (from: number, to: number) => PageResult<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new PagingError(`query failed: ${error.code ?? ''} ${error.message}`);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return out;
    if (out.length >= MAX_ROWS) throw new PagingError('too many rows to load at once');
  }
}

/** fetchAll, shaped like a single query result ({ data }) for code that destructures it. */
export async function fetchAllData<T>(page: (from: number, to: number) => PageResult<T>): Promise<{ data: T[] }> {
  return { data: await fetchAll(page) };
}
