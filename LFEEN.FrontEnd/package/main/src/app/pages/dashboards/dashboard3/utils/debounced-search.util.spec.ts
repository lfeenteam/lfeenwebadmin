import { fakeAsync, tick } from '@angular/core/testing';
import { DebouncedSearch, LIST_SEARCH_DEBOUNCE_MS } from './debounced-search.util';

// BUG-3950: typing in buildings / units / accounts sent one request per keystroke.
describe('DebouncedSearch (BUG-3950)', () => {
  let applied: number;
  let search: DebouncedSearch;

  beforeEach(() => {
    applied = 0;
    search = new DebouncedSearch(() => applied++);
  });

  it('applies once after typing pauses, while the box updates on every key', fakeAsync(() => {
    for (const q of ['ا', 'ال', 'الر', 'الري', 'الريا', 'الرياض']) {
      search.set(q);
      expect(search.typed()).toBe(q);
      tick(180);
    }
    expect(search.applied()).toBe('');
    expect(applied).toBe(0);

    tick(LIST_SEARCH_DEBOUNCE_MS);
    expect(search.applied()).toBe('الرياض');
    expect(applied).toBe(1);
  }));

  it('trims, and does not re-apply the same term', fakeAsync(() => {
    search.set('test');
    tick(LIST_SEARCH_DEBOUNCE_MS);
    search.set('test ');
    tick(LIST_SEARCH_DEBOUNCE_MS);
    expect(search.typed()).toBe('test ');
    expect(search.applied()).toBe('test');
    expect(applied).toBe(1);
  }));

  it('clears at once, and a pending term never lands after the clear', fakeAsync(() => {
    search.set('test');
    tick(LIST_SEARCH_DEBOUNCE_MS);
    search.set('abc');
    tick(100);
    search.set('');
    expect(search.applied()).toBe('');
    expect(applied).toBe(2);

    tick(LIST_SEARCH_DEBOUNCE_MS * 2);
    expect(search.applied()).toBe('');
    expect(applied).toBe(2);
  }));

  it('treats a whitespace-only box as empty', fakeAsync(() => {
    search.set('   ');
    expect(search.applied()).toBe('');
    expect(applied).toBe(1);
    tick(LIST_SEARCH_DEBOUNCE_MS);
    expect(applied).toBe(1);
  }));
});
