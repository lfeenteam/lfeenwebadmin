/**
 * BUG-4392: the last filters each list page had (?status=&search=&page=…), keyed by the
 * list's route ('demo-accounts', 'platform-offers'). The header breadcrumb of a details page
 * whose route sets `breadcrumbKeepListQuery` links back to its list with them, like the back
 * arrow does. Kept in memory only — a search can hold a name or phone, which must not go to
 * localStorage.
 */
const memory = new Map<string, Record<string, string>>();

/** Stores the list's current query; empty values (null, undefined, '') are left out. */
export function rememberListQuery(list: string, query: Record<string, unknown>): void {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined || value === '') continue;
    clean[key] = String(value);
  }
  memory.set(list, clean);
}

/** The list's last query, or null when it has none (the link then opens the list as is). */
export function recallListQuery(list: string): Record<string, string> | null {
  const query = memory.get(list);
  return query && Object.keys(query).length ? { ...query } : null;
}

/** For tests. */
export function clearListQueryMemory(): void {
  memory.clear();
}
