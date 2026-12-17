/** One page request of a server-searched list. */
export interface PagedQuery {
  search: string;
  page: number;
}

/** What a page request brought back. */
export interface PagedResult<T> {
  items: T[];
  hasMore: boolean;
  totalCount?: number;
}

/**
 * Bookkeeping of a list searched on the server a page at a time — the unit pickers of
 * the change-unit dialog and the platform-offer form (BUG-4205). The component sends the
 * requests; this class only decides which page to ask for and what to show.
 *
 * Rules that keep units from going missing without a word:
 * - The next page always follows the last page that ARRIVED (`loadedPage + 1`), never
 *   the last one asked for — a failed page is not skipped.
 * - After a failure nothing loads on its own (scroll / «more»); only `retry()` asks
 *   again, for the very page that failed.
 * - A page that belongs to an older search is ignored.
 */
export class PagedListState<T extends { id: number | string }> {
  /** Every page of the current search that arrived, in order, without repeats. */
  items: T[] = [];
  loading = false;
  /** The last request failed; only `retry()` continues. */
  failed = false;
  /** The server holds more pages of the current search. */
  hasMore = false;
  /** The server's count of matches for the current search. */
  total = 0;
  /** The search `items` belong to. */
  search = '';
  /** The last page of `search` that arrived (0: none yet). */
  loadedPage = 0;
  /** The request in flight, or the one that failed — what `retry()` repeats. */
  private last: PagedQuery = { search: '', page: 1 };

  /** First page of a (new) search. */
  first(search: string): PagedQuery {
    return { search, page: 1 };
  }

  /** The page after the last one that arrived, or null when none may be asked now. */
  next(): PagedQuery | null {
    if (this.loading || this.failed || !this.hasMore) return null;
    return { search: this.search, page: this.loadedPage + 1 };
  }

  /** The request to repeat: the failed (or last) one. */
  retry(): PagedQuery {
    return { ...this.last };
  }

  /** A request is going out. */
  begin(q: PagedQuery): void {
    this.last = { ...q };
    this.loading = true;
    this.failed = false;
  }

  /** A page arrived. `items` may be pre-filtered by the caller; `hasMore` is the server's. */
  succeed(q: PagedQuery, r: PagedResult<T>): void {
    this.loading = false;
    this.failed = false;
    if (q.page === 1) {
      this.search = q.search;
      this.items = [...r.items];
    } else {
      if (q.search !== this.search) return; // a page of an older search
      const seen = new Set(this.items.map(u => u.id));
      this.items = [...this.items, ...r.items.filter(u => !seen.has(u.id))];
    }
    this.loadedPage = q.page;
    this.hasMore = r.hasMore;
    this.total = r.totalCount ?? this.items.length;
  }

  /** A page failed: what arrived before stays, and the same page waits for `retry()`. */
  fail(q: PagedQuery): void {
    this.loading = false;
    this.failed = true;
    if (q.page === 1) {
      this.search = q.search;
      this.items = [];
      this.loadedPage = 0;
      this.hasMore = false;
      this.total = 0;
    }
  }
}
