import { Component, Input, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Params, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, map } from 'rxjs';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { CoreService } from 'src/app/services/core.service';
import { AdminNotificationsStore } from '../../services/admin-notifications-store.service';
import { NotificationNavigator } from '../../services/notification-navigator.service';
import { NotificationsComponent } from './notifications.component';
import { typesOf } from './notification-presentation';

/**
 * BUG-4517: the selected tab (and the "show older" pages) live in the URL — ?tab=reviews&pages=2 —
 * so Back from an opened notification or a reload brings the same list back, like the other lists.
 */

@Component({ selector: 'i-tabler', standalone: true, template: '' })
class IconStub {
  @Input() name = '';
}

const item = (n: number) => ({
  id: `n${n}`, type: 'PropertyReviewRequested', title: `N${n}`, body: '', isRead: false, readAt: null,
  createdAt: new Date(2026, 0, 1).toISOString(), referenceId: null, referenceType: null,
});

describe('BUG-4517 – Notifications: the tab and loaded pages survive Back / reload', () => {
  let fixture: ComponentFixture<NotificationsComponent>;
  let store: ReturnType<typeof makeStore>;
  let router: { navigate: jasmine.Spy };
  let query$: BehaviorSubject<Params>;

  function makeStore(initialized = true) {
    return {
      items: signal<ReturnType<typeof item>[]>([]), categoryItems: signal<ReturnType<typeof item>[]>([]),
      unreadCount: signal(0), markingAll: signal(false), deletingIds: signal<ReadonlySet<string>>(new Set()),
      forbidden: signal(false), initialized: signal(initialized), loading: signal(false), loadingMore: signal(false),
      listError: signal(false), loadMoreError: signal(false), hasMore: signal(true),
      categoryLoading: signal(false), categoryLoadingMore: signal(false),
      categoryListError: signal(false), categoryLoadMoreError: signal(false), categoryHasMore: signal(true),
      refresh: jasmine.createSpy('refresh'),
      restoreFirstPages: jasmine.createSpy('restoreFirstPages'),
      setCategoryTypes: jasmine.createSpy('setCategoryTypes'),
      loadMore: jasmine.createSpy('loadMore').and.resolveTo(true),
      loadMoreCategory: jasmine.createSpy('loadMoreCategory').and.resolveTo(true),
      markAllAsRead: jasmine.createSpy('markAllAsRead'), delete: jasmine.createSpy('delete'),
    };
  }

  function create(params: Params = {}, initialized = true) {
    store = makeStore(initialized);
    router = { navigate: jasmine.createSpy('navigate').and.resolveTo(true) };
    query$ = new BehaviorSubject<Params>(params);
    const route = {
      get snapshot() { return { queryParamMap: convertToParamMap(query$.value) }; },
      queryParamMap: query$.pipe(map(p => convertToParamMap(p))),
    };
    TestBed.configureTestingModule({
      imports: [NotificationsComponent, TranslateModule.forRoot(), NoopAnimationsModule],
      providers: [
        { provide: AdminNotificationsStore, useValue: store },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: route },
        { provide: NotificationNavigator, useValue: { openingId: signal(null), open: jasmine.createSpy(), openInNewTab: jasmine.createSpy(), hasDestination: () => false } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error']) },
      ],
    });
    TestBed.overrideComponent(NotificationsComponent, { remove: { imports: [TablerIconsModule] }, add: { imports: [IconStub] } });
    fixture = TestBed.createComponent(NotificationsComponent);
    fixture.detectChanges();
  }

  const tabs = () => Array.from(fixture.nativeElement.querySelectorAll('.tab-btn')) as HTMLButtonElement[];
  const lastQuery = () => router.navigate.calls.mostRecent().args[1];

  afterEach(() => fixture?.destroy());

  it('no ?tab= → «الكل», page 1 only, exactly as before', () => {
    create();
    expect(fixture.componentInstance.activeCategory()).toBe('all');
    expect(store.refresh).toHaveBeenCalledOnceWith(1);
    expect(store.setCategoryTypes).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('clicking «المراجعات» writes ?tab=reviews (no history entry) and drops the old ?pages=', () => {
    create();
    tabs()[2].click();

    expect(store.setCategoryTypes).toHaveBeenCalledOnceWith(typesOf('reviews'));
    expect(lastQuery()).toEqual(jasmine.objectContaining({
      queryParams: { tab: 'reviews', pages: null }, queryParamsHandling: 'merge', replaceUrl: true,
    }));
  });

  it('back to «الكل» removes ?tab= from the URL', () => {
    create({ tab: 'reviews' });
    tabs()[0].click();
    expect(lastQuery().queryParams).toEqual({ tab: null, pages: null });
    expect(store.setCategoryTypes.calls.mostRecent().args).toEqual([null]);
  });

  it('Back / reload on ?tab=reviews opens «المراجعات» and asks for its types', () => {
    create({ tab: 'reviews' });
    expect(fixture.componentInstance.activeCategory()).toBe('reviews');
    expect(store.setCategoryTypes).toHaveBeenCalledOnceWith(typesOf('reviews'), 1);
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
    // The shared inbox still gets its usual page-1 refresh.
    expect(store.refresh).toHaveBeenCalledOnceWith(1);
  });

  it('?tab=inquiries&pages=2 brings the two loaded pages of «الاستفسارات» back', () => {
    create({ tab: 'inquiries', pages: '2' });
    expect(store.setCategoryTypes).toHaveBeenCalledOnceWith(typesOf('inquiries'), 2);
  });

  it('?pages=3 on «الكل» refreshes the inbox with 3 pages', () => {
    create({ pages: '3' });
    expect(store.refresh).toHaveBeenCalledOnceWith(3);
  });

  it('reload before the inbox first loaded: the pages are handed to the first load', () => {
    create({ pages: '2' }, false);
    expect(store.refresh).not.toHaveBeenCalled();
    expect(store.restoreFirstPages).toHaveBeenCalledOnceWith(2);
  });

  it('unknown ?tab= / bad ?pages= fall back to «الكل», page 1; ?pages= is capped at 10', () => {
    create({ tab: 'hacked', pages: '-4' });
    expect(fixture.componentInstance.activeCategory()).toBe('all');
    expect(store.refresh).toHaveBeenCalledOnceWith(1);
    fixture.destroy();
    TestBed.resetTestingModule();

    create({ tab: 'reviews', pages: '999' });
    expect(store.setCategoryTypes).toHaveBeenCalledOnceWith(typesOf('reviews'), 10);
  });

  it('"show older" writes the pages the list spans into ?pages=', fakeAsync(() => {
    create({ tab: 'reviews' });
    store.categoryItems.set(Array.from({ length: 40 }, (_, i) => item(i)));
    fixture.componentInstance.loadMore();
    flushMicrotasks();

    expect(store.loadMoreCategory).toHaveBeenCalled();
    expect(lastQuery()).toEqual(jasmine.objectContaining({ queryParams: { pages: 2 }, replaceUrl: true }));
  }));

  it('a failed "show older" leaves the URL alone', fakeAsync(() => {
    create();
    store.loadMore.and.resolveTo(false);
    fixture.componentInstance.loadMore();
    flushMicrotasks();
    expect(router.navigate).not.toHaveBeenCalled();
  }));

  it('a page that comes back after a tab switch does not touch the new tab\'s URL', fakeAsync(() => {
    create();
    let finish!: (ok: boolean) => void;
    store.loadMore.and.returnValue(new Promise<boolean>(r => (finish = r)));
    fixture.componentInstance.loadMore();
    tabs()[1].click();
    const calls = router.navigate.calls.count();
    finish(true);
    flushMicrotasks();
    expect(router.navigate.calls.count()).toBe(calls);
  }));

  it('our own URL write does not reload the tab; a URL change from outside (Back/Forward) does', () => {
    create();
    tabs()[2].click();
    query$.next({ tab: 'reviews' }); // our write landing
    expect(store.setCategoryTypes).toHaveBeenCalledTimes(1);

    query$.next({ tab: 'complaints', pages: '2' }); // e.g. Forward to another entry
    expect(fixture.componentInstance.activeCategory()).toBe('complaints');
    expect(store.setCategoryTypes.calls.mostRecent().args).toEqual([typesOf('complaints'), 2]);

    query$.next({}); // back to «الكل»
    expect(fixture.componentInstance.activeCategory()).toBe('all');
    expect(store.setCategoryTypes.calls.mostRecent().args).toEqual([null]);
  });

  it('retry on a reopened tab re-reads its pages, not page 1 only', () => {
    create({ tab: 'reviews', pages: '2' });
    fixture.componentInstance.retry();
    expect(store.refresh.calls.mostRecent().args).toEqual([1, 2]);
  });
});
