// Every row a query matches, not the first thousand.
//
// PostgREST answers at most 1,000 rows and says nothing about the rest,
// so a read with no page kept working while it was quietly dropping
// records: on 2026-12-22 the coach suggestions were missing 461 of 1,461
// coaches, the board and Today's Strong Matches were reading 1,000 of the
// stored fits, and a limit of 5,000 could never have returned more than
// 1,000. Any read of a table that can pass a thousand rows goes through
// here. Held by src/laws/readAllLaws.test.ts.
//
// The query must have a total order (end it with .order("id")), or a row
// can sit on two pages and another on none.

export const PAGE_ROWS = 1000;

interface Page<T> {
  data: T[] | null;
  error: { message: string } | null;
}

// Same shape as a query's own answer, so it drops in where one was.
// An error on any page is the answer: a partial list is never passed off
// as the whole one.
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<Page<T>>): Promise<Page<T>> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1);
    if (error) return { data: null, error };
    const got = data ?? [];
    rows.push(...got);
    if (got.length < PAGE_ROWS) return { data: rows, error: null };
  }
}

// Ids for an `.in()` filter, a few at a time: they travel in the URL, and
// production answers 400 to one with several hundred ids in it.
export const ID_CHUNK = 100;

export function chunks<T>(ids: readonly T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}
