import { PagedListState, PagedQuery } from './paged-list-state';

/** BUG-4205: paging rules shared by the change-unit dialog and the platform-offer unit picker. */
describe('PagedListState (BUG-4205)', () => {
  type U = { id: number };
  const ids = (from: number, to: number): U[] => Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i }));

  let s: PagedListState<U>;
  const ok = (q: PagedQuery, items: U[], hasMore: boolean) => { s.begin(q); s.succeed(q, { items, hasMore, totalCount: 150 }); };
  const ko = (q: PagedQuery) => { s.begin(q); s.fail(q); };

  beforeEach(() => (s = new PagedListState<U>()));

  it('continues after the last page that arrived', () => {
    ok(s.first(''), ids(1, 50), true);
    expect(s.next()).toEqual({ search: '', page: 2 });
    ok(s.next()!, ids(51, 100), true);
    ok(s.next()!, ids(101, 150), false);
    expect(s.items.length).toBe(150);
    expect(s.next()).toBeNull();
  });

  it('a failed middle page is never skipped: nothing loads on its own, retry asks for the same page', () => {
    ok(s.first(''), ids(1, 50), true);
    ko(s.next()!); // page 2 fails
    expect(s.failed).toBeTrue();
    expect(s.items.length).toBe(50); // what arrived stays
    expect(s.next()).toBeNull(); // scroll / «more» ask nothing
    expect(s.retry()).toEqual({ search: '', page: 2 });
    ok(s.retry(), ids(51, 100), true);
    expect(s.next()).toEqual({ search: '', page: 3 });
    ok(s.next()!, ids(101, 150), false);
    expect(s.items.map(u => u.id)).toEqual(ids(1, 150).map(u => u.id));
  });

  it('nothing is asked while a page is loading', () => {
    ok(s.first(''), ids(1, 50), true);
    s.begin(s.next()!);
    expect(s.next()).toBeNull();
  });

  it('a failed first page empties the list and retry asks for page 1 of that search', () => {
    ok(s.first(''), ids(1, 50), true);
    ko(s.first('غرفة'));
    expect(s.items).toEqual([]);
    expect(s.hasMore).toBeFalse();
    expect(s.retry()).toEqual({ search: 'غرفة', page: 1 });
  });

  it('a new search starts over, and a late page of the old search is ignored', () => {
    ok(s.first(''), ids(1, 50), true);
    const stale = s.next()!;
    ok(s.first('7'), [{ id: 7 }], false);
    s.succeed(stale, { items: ids(51, 100), hasMore: true });
    expect(s.items.map(u => u.id)).toEqual([7]);
    expect(s.search).toBe('7');
  });

  it('pages that overlap (a unit added meanwhile) show each unit once', () => {
    ok(s.first(''), ids(1, 50), true);
    ok(s.next()!, ids(50, 99), false);
    expect(s.items.length).toBe(99);
  });
});
