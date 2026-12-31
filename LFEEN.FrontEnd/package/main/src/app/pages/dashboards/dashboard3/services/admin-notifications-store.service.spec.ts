import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from './login/login.service';
import { AdminNotificationsService } from './admin-notifications.service';
import { AdminNotificationsStore } from './admin-notifications-store.service';
import {
  AdminNotification,
  AdminNotificationQuery,
  AdminNotificationRealtimeEvent,
  notificationPlatform,
} from '../interfaces/admin-notification.model';
import { ActivePlatform } from './platform.service';

const COMPLAINT = 'ComplaintCreated';
const ALERT = 'SystemAlert';

const notification = (n: number, type = ALERT): AdminNotification => ({
  id: `n${n}`, type, title: `Notification ${n}`, body: '', isRead: false, readAt: null,
  createdAt: new Date(2026, 0, 1, 0, 0, 1000 - n).toISOString(), referenceId: null, referenceType: null,
});

const ids = (list: AdminNotification[]) => list.map(n => n.id);

/**
 * In-memory stand-in for AdminNotificationsController: newest first, `Skip((page-1)*pageSize)`,
 * optional `types` filter, and DELETE removes the row, so later rows slide up like on the real server.
 */
class FakeNotificationsApi {
  rows: AdminNotification[] = [];
  requests: AdminNotificationQuery[] = [];

  getNotifications(query: AdminNotificationQuery = {}) {
    this.requests.push(query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const rows = query.types?.length ? this.rows.filter(n => query.types!.includes(n.type)) : this.rows;
    return of({
      items: rows.slice((page - 1) * pageSize, page * pageSize),
      totalCount: rows.length,
      page,
      pageSize,
      totalPages: Math.ceil(rows.length / pageSize),
    });
  }

  getUnreadCount() {
    return of({ unreadCount: this.rows.filter(n => !n.isRead).length });
  }

  delete(id: string) {
    this.rows = this.rows.filter(n => n.id !== id);
    return of({ success: true, message: '' });
  }

  markAsRead() {
    return of({ success: true, message: '' });
  }

  readAllCalls: (readonly string[] | undefined)[] = [];

  /** Like AdminNotificationService.MarkAllAsReadAsync: `types` (BUG-4518) narrows it, none = all. */
  markAllAsRead(types?: readonly string[]) {
    this.readAllCalls.push(types);
    this.rows = this.rows.map(n => (!types?.length || types.includes(n.type) ? { ...n, isRead: true } : n));
    return of({ success: true, message: '' });
  }
}

/** BUG-3707: "show older notifications" after a delete must not skip the items that slid up. */
describe('AdminNotificationsStore: show older after delete (BUG-3707)', () => {
  let store: AdminNotificationsStore;
  let api: FakeNotificationsApi;

  /** Clicks "show older" until the button would hide, like an admin scrolling to the end. */
  const loadAll = (load: () => void, hasMore: () => boolean) => {
    for (let i = 0; i < 20 && hasMore(); i++) load();
  };

  beforeEach(() => {
    api = new FakeNotificationsApi();
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminNotificationsService, useValue: api },
        { provide: LoginService, useValue: { loggingOut$: new Subject<void>(), getToken: () => '' } },
        {
          provide: CoreService,
          useValue: { getLanguage: () => 'ar', getOptionsSignal: () => signal({ language: 'ar' }) },
        },
        { provide: ToastrService, useValue: { info: jasmine.createSpy('info') } },
      ],
    });
    store = TestBed.inject(AdminNotificationsStore);
  });

  describe('"All" feed', () => {
    beforeEach(() => {
      api.rows = Array.from({ length: 45 }, (_, i) => notification(i + 1));
      store.refresh();
    });

    it('without deletes pages 2, 3 as before and shows all 45', () => {
      loadAll(() => store.loadMore(), () => store.hasMore());

      expect(api.requests.map(r => r.page)).toEqual([1, 2, 3]);
      expect(ids(store.items())).toEqual(ids(api.rows));
      expect(store.hasMore()).toBeFalse();
    });

    it('delete 1 of the first 20 → #21 still appears, all 44 once and in order', async () => {
      await store.delete('n5');
      loadAll(() => store.loadMore(), () => store.hasMore());

      expect(store.items().length).toBe(44);
      expect(ids(store.items())).toEqual(ids(api.rows));
      expect(ids(store.items())).toContain('n21');
      expect(ids(store.items())).not.toContain('n5');
      expect(store.hasMore()).toBeFalse();
    });

    it('delete 3 of the first 20 → none of the 3 that slid up is skipped', async () => {
      await store.delete('n2');
      await store.delete('n10');
      await store.delete('n19');
      loadAll(() => store.loadMore(), () => store.hasMore());

      expect(store.items().length).toBe(42);
      expect(ids(store.items())).toEqual(ids(api.rows));
      expect(new Set(ids(store.items())).size).toBe(42);
    });

    it('delete after page 2 is loaded → page 3 still brings every remaining item', async () => {
      store.loadMore();
      await store.delete('n3');
      await store.delete('n33');
      loadAll(() => store.loadMore(), () => store.hasMore());

      expect(ids(store.items())).toEqual(ids(api.rows));
    });

    it('deleting everything shown hides "show older" only once the server has nothing left', async () => {
      for (let i = 1; i <= 20; i++) await store.delete(`n${i}`);

      expect(store.items().length).toBe(0);
      expect(store.hasMore()).toBeTrue();
      loadAll(() => store.loadMore(), () => store.hasMore());
      expect(ids(store.items())).toEqual(ids(api.rows));
    });

    it('a live notification plus a delete → no duplicates and nothing missing', async () => {
      const live = notification(0);
      api.rows = [live, ...api.rows];
      const event: AdminNotificationRealtimeEvent = {
        id: live.id, type: live.type, titleAr: live.title, titleEn: live.title, bodyAr: '', bodyEn: '',
        isRead: false, createdAt: live.createdAt, referenceId: null, referenceType: null, unreadCount: 46,
      };
      (store as unknown as { receive(e: AdminNotificationRealtimeEvent): void }).receive(event);
      await store.delete('n7');
      loadAll(() => store.loadMore(), () => store.hasMore());

      expect(ids(store.items())).toEqual(ids(api.rows));
      expect(new Set(ids(store.items())).size).toBe(api.rows.length);
    });

    it('a page that brings nothing new moves on to the next page instead of repeating it', () => {
      // List out of step with the server (e.g. a delete made in another tab): page 2 repeats what's shown.
      const realGet = api.getNotifications.bind(api);
      let first = true;
      spyOn(api, 'getNotifications').and.callFake((q: AdminNotificationQuery = {}) => {
        if (q.page === 2 && first) {
          first = false;
          api.requests.push(q);
          return of({ items: api.rows.slice(0, 20), totalCount: 45, page: 2, pageSize: 20, totalPages: 3 });
        }
        return realGet(q);
      });

      store.loadMore();
      expect(store.items().length).toBe(20);
      store.loadMore();
      expect(api.requests.map(r => r.page)).toEqual([1, 2, 3]);
    });
  });

  describe('category tab feed', () => {
    beforeEach(() => {
      // 45 complaints mixed with other types, so the tab's server-side filter is exercised.
      api.rows = Array.from({ length: 90 }, (_, i) => notification(i + 1, i % 2 === 0 ? COMPLAINT : ALERT));
      store.refresh();
      store.setCategoryTypes([COMPLAINT]);
    });

    const complaints = () => api.rows.filter(n => n.type === COMPLAINT);

    it('delete 1 in the tab → the complaint that slid up still appears', async () => {
      const deleted = store.categoryItems()[4].id;
      await store.delete(deleted);
      loadAll(() => store.loadMoreCategory(), () => store.categoryHasMore());

      expect(store.categoryItems().length).toBe(44);
      expect(ids(store.categoryItems())).toEqual(ids(complaints()));
      expect(api.requests.filter(r => r.types).every(r => r.types![0] === COMPLAINT)).toBeTrue();
    });

    it('delete 3 in the tab → all remaining complaints once and in order', async () => {
      for (const i of [0, 8, 15]) await store.delete(store.categoryItems()[i].id);
      loadAll(() => store.loadMoreCategory(), () => store.categoryHasMore());

      expect(ids(store.categoryItems())).toEqual(ids(complaints()));
      expect(new Set(ids(store.categoryItems())).size).toBe(42);
    });

    it('a delete in the tab also keeps the "All" feed complete', async () => {
      await store.delete(store.categoryItems()[2].id);
      loadAll(() => store.loadMore(), () => store.hasMore());

      expect(ids(store.items())).toEqual(ids(api.rows));
    });
  });
});

/** BUG-5327: a double click on "delete" sends one DELETE, and a late 404 can't lower the totals twice. */
describe('AdminNotificationsStore: delete in flight (BUG-5327)', () => {
  let store: AdminNotificationsStore;
  let api: FakeNotificationsApi;

  beforeEach(() => {
    api = new FakeNotificationsApi();
    api.rows = Array.from({ length: 21 }, (_, i) => notification(i + 1, i % 2 === 0 ? COMPLAINT : ALERT));
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminNotificationsService, useValue: api },
        { provide: LoginService, useValue: { loggingOut$: new Subject<void>(), getToken: () => '' } },
        {
          provide: CoreService,
          useValue: { getLanguage: () => 'ar', getOptionsSignal: () => signal({ language: 'ar' }) },
        },
        { provide: ToastrService, useValue: { info: jasmine.createSpy('info') } },
      ],
    });
    store = TestBed.inject(AdminNotificationsStore);
    store.refresh();
  });

  /** Holds every DELETE open until the test answers it, like a slow server. */
  const slowDelete = () => {
    const pending: Subject<{ success: boolean; message: string }>[] = [];
    spyOn(api, 'delete').and.callFake(() => {
      const reply = new Subject<{ success: boolean; message: string }>();
      pending.push(reply);
      return reply.asObservable();
    });
    return pending;
  };
  const succeed = (reply: Subject<{ success: boolean; message: string }>) => {
    reply.next({ success: true, message: '' });
    reply.complete();
  };

  it('two clicks while the first DELETE runs → one request, id locked until it answers', async () => {
    const pending = slowDelete();
    const first = store.delete('n1');
    const second = store.delete('n1');

    expect(api.delete).toHaveBeenCalledTimes(1);
    expect(store.deletingIds().has('n1')).toBeTrue();
    await expectAsync(second).toBeResolvedTo(true); // ignored, so no error toast

    succeed(pending[0]);
    await expectAsync(first).toBeResolvedTo(true);
    expect(store.deletingIds().has('n1')).toBeFalse();
    expect(ids(store.items())).not.toContain('n1');
  });

  it('a 500 → one failure, the item stays and can be deleted again', async () => {
    const pending = slowDelete();
    const first = store.delete('n1');
    void store.delete('n1');
    pending[0].error(new HttpErrorResponse({ status: 500 }));

    await expectAsync(first).toBeResolvedTo(false);
    expect(api.delete).toHaveBeenCalledTimes(1);
    expect(store.deletingIds().has('n1')).toBeFalse();
    expect(ids(store.items())).toContain('n1');

    void store.delete('n1');
    expect(api.delete).toHaveBeenCalledTimes(2); // retry is allowed after the failure
  });

  it('only that item is locked; another notification deletes in parallel', () => {
    slowDelete();
    void store.delete('n1');
    void store.delete('n2');

    expect(api.delete).toHaveBeenCalledTimes(2);
    expect(store.deletingIds().has('n1')).toBeTrue();
    expect(store.deletingIds().has('n2')).toBeTrue();
  });

  it('a late 404 for an id already dropped → totals stay, "show older" still loads the last item', async () => {
    await store.delete('n1'); // 21 → 20 on the server, 19 shown, total 20
    expect(store.hasMore()).toBeTrue();

    spyOn(api, 'delete').and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    await expectAsync(store.delete('n1')).toBeResolvedTo(true);

    expect(store.hasMore()).toBeTrue();
    store.loadMore();
    expect(ids(store.items())).toEqual(ids(api.rows));
    expect(store.items().length).toBe(20);
  });

  it('a late 404 does not lower the category tab total either', async () => {
    api.rows = Array.from({ length: 41 }, (_, i) => notification(i + 1, i % 2 === 0 ? COMPLAINT : ALERT));
    store.refresh();
    store.setCategoryTypes([COMPLAINT]); // 21 complaints: 20 on page 1, one older
    const id = store.categoryItems()[0].id;
    await store.delete(id);
    expect(store.categoryItems().length).toBe(19);
    expect(store.categoryHasMore()).toBeTrue();

    spyOn(api, 'delete').and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    await store.delete(id);

    expect(store.categoryHasMore()).toBeTrue();
    store.loadMoreCategory();
    expect(ids(store.categoryItems())).toEqual(ids(api.rows.filter(n => n.type === COMPLAINT)));
    expect(store.categoryItems().length).toBe(20);
  });
});

/** BUG-4517: a reopened notifications page (?pages=N) brings its loaded pages back. */
describe('AdminNotificationsStore: restoring loaded pages (BUG-4517)', () => {
  let store: AdminNotificationsStore;
  let api: FakeNotificationsApi;

  beforeEach(() => {
    api = new FakeNotificationsApi();
    api.rows = Array.from({ length: 90 }, (_, i) => notification(i + 1, i % 2 === 0 ? COMPLAINT : ALERT));
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminNotificationsService, useValue: api },
        { provide: LoginService, useValue: { loggingOut$: new Subject<void>(), getToken: () => '' } },
        { provide: CoreService, useValue: { getLanguage: () => 'ar', getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: { info: jasmine.createSpy('info') } },
      ],
    });
    store = TestBed.inject(AdminNotificationsStore);
  });

  const complaints = () => api.rows.filter(n => n.type === COMPLAINT);

  it('refresh() with no pages asks page 1 exactly as before', () => {
    store.refresh();
    expect(api.requests).toEqual([{ page: 1, pageSize: 20 }]);
    expect(store.items().length).toBe(20);
  });

  it('refresh(3) shows pages 1–3 in order, asking 20 per page, and "show older" goes on with page 4', () => {
    store.refresh(3);
    expect(api.requests.map(r => [r.page, r.pageSize])).toEqual([[1, 20], [2, 20], [3, 20]]);
    expect(ids(store.items())).toEqual(ids(api.rows.slice(0, 60)));
    expect(store.hasMore()).toBeTrue();

    store.loadMore();
    expect(api.requests[api.requests.length - 1].page).toBe(4);
    expect(ids(store.items())).toEqual(ids(api.rows.slice(0, 80)));
  });

  it('setCategoryTypes(types, 2) restores the tab with its 2 pages, every request filtered', () => {
    store.refresh();
    store.setCategoryTypes([COMPLAINT], 2);
    expect(ids(store.categoryItems())).toEqual(ids(complaints().slice(0, 40)));
    expect(api.requests.filter(r => r.types).map(r => r.page)).toEqual([1, 2]);
    expect(store.categoryHasMore()).toBeTrue();
  });

  it('more pages than exist just shows everything once', () => {
    store.refresh();
    store.setCategoryTypes([COMPLAINT], 5);
    expect(ids(store.categoryItems())).toEqual(ids(complaints()));
    expect(store.categoryHasMore()).toBeFalse();
  });

  it('pages are capped at 10 and bad values mean 1', () => {
    store.refresh(50);
    expect(api.requests.length).toBe(10);
    api.requests = [];
    store.refresh(-2);
    expect(api.requests).toEqual([{ page: 1, pageSize: 20 }]);
  });

  it('reload before the first load: restoreFirstPages(2) is used by the shell\'s first refresh()', () => {
    store.restoreFirstPages(2);
    expect(api.requests.length).toBe(0); // nothing until the inbox loads
    store.refresh();
    expect(store.items().length).toBe(40);
    // Used once: later refreshes are page 1 again, like before.
    store.refresh();
    expect(store.items().length).toBe(20);
  });

  it('a tab restored before the first load keeps its pages through the shell\'s first refresh()', () => {
    store.setCategoryTypes([COMPLAINT], 2);
    store.refresh(); // the shell's connect() → refresh()
    expect(store.categoryItems().length).toBe(40);
  });

  it('loadMore resolves true when a page came back, false when there is nothing to load', async () => {
    store.refresh();
    expect(await store.loadMore()).toBeTrue();
    store.setCategoryTypes([COMPLAINT], 3);
    expect(await store.loadMoreCategory()).toBeFalse(); // all 45 already shown
  });
});

/** BUG-4518: «تعليم الكل كمقروء» inside a tab marks only that tab's types. */
describe('AdminNotificationsStore: mark all read per tab (BUG-4518)', () => {
  const REVIEW = 'PropertyReviewRequested';
  const INQUIRY = 'SupportTicketCreated';
  let store: AdminNotificationsStore;
  let api: FakeNotificationsApi;

  beforeEach(() => {
    api = new FakeNotificationsApi();
    // The QA account: 1 complaint, 29 reviews, 8 inquiries = 38 unread.
    api.rows = [
      notification(1, COMPLAINT),
      ...Array.from({ length: 29 }, (_, i) => notification(100 + i, REVIEW)),
      ...Array.from({ length: 8 }, (_, i) => notification(200 + i, INQUIRY)),
    ];
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminNotificationsService, useValue: api },
        { provide: LoginService, useValue: { loggingOut$: new Subject<void>(), getToken: () => '' } },
        { provide: CoreService, useValue: { getLanguage: () => 'ar', getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: { info: jasmine.createSpy('info') } },
      ],
    });
    store = TestBed.inject(AdminNotificationsStore);
    store.refresh();
  });

  it('with types: sends them, marks only that tab read, and the bell goes 38 → 9', async () => {
    store.setCategoryTypes([REVIEW]);
    expect(store.unreadCount()).toBe(38);

    expect(await store.markAllAsRead([REVIEW])).toBeTrue();

    expect(api.readAllCalls).toEqual([[REVIEW]]);
    expect(store.unreadCount()).toBe(9);
    expect(store.categoryItems().every(n => n.isRead)).toBeTrue();
    // The "All" feed: reviews read, the complaint and inquiries still unread.
    expect(store.items().filter(n => n.type === REVIEW).every(n => n.isRead)).toBeTrue();
    expect(store.items().filter(n => n.type !== REVIEW).every(n => !n.isRead)).toBeTrue();
  });

  it('without types: everything as before (one request with no types, bell 0)', async () => {
    expect(await store.markAllAsRead()).toBeTrue();
    expect(api.readAllCalls).toEqual([undefined]);
    expect(store.unreadCount()).toBe(0);
    expect(store.items().every(n => n.isRead)).toBeTrue();
  });

  it('an empty types list counts as "all" (never a filtered request with no types)', async () => {
    await store.markAllAsRead([]);
    expect(api.readAllCalls).toEqual([undefined]);
    expect(store.unreadCount()).toBe(0);
  });

  it('a failed request changes nothing', async () => {
    spyOn(api, 'markAllAsRead').and.returnValue(throwError(() => new Error('500')));
    expect(await store.markAllAsRead([REVIEW])).toBeFalse();
    expect(store.unreadCount()).toBe(38);
    expect(store.items().every(n => !n.isRead)).toBeTrue();
    expect(store.markingAll()).toBeFalse();
  });
});

/** TAS-3677: each platform has its own inbox and bell count. */
describe('AdminNotificationsStore: per platform (TAS-3677)', () => {
  let store: AdminNotificationsStore;
  let api: FakeNotificationsApi;
  let active: ActivePlatform;
  let toastr: { info: jasmine.Spy };
  const countCalls: unknown[][] = [];

  const event = (id: string, type: string): AdminNotificationRealtimeEvent => ({
    id, type, titleAr: id, titleEn: id, bodyAr: '', bodyEn: '', isRead: false,
    createdAt: new Date().toISOString(), referenceId: null, referenceType: null, unreadCount: 99, showBrowserAlert: true,
  });
  const receive = (e: AdminNotificationRealtimeEvent) =>
    (store as unknown as { receive(e: AdminNotificationRealtimeEvent): void }).receive(e);

  beforeEach(() => {
    api = new FakeNotificationsApi();
    countCalls.length = 0;
    const realCount = api.getUnreadCount.bind(api);
    spyOn(api, 'getUnreadCount').and.callFake((...args: unknown[]) => {
      countCalls.push(args);
      return realCount();
    });
    toastr = { info: jasmine.createSpy('info') };
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminNotificationsService, useValue: api },
        { provide: LoginService, useValue: { loggingOut$: new Subject<void>(), getToken: () => '' } },
        { provide: CoreService, useValue: { getLanguage: () => 'ar', getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    active = TestBed.inject(ActivePlatform);
  });

  it('platforms off: requests carry no platform (exactly as before)', () => {
    store = TestBed.inject(AdminNotificationsStore);
    store.refresh();
    expect(api.requests.every(r => !('platform' in r))).toBeTrue();
    expect(countCalls[0]).toEqual([]);
  });

  it('inside Lfeen Ride: the list and the bell ask for platform=ride', () => {
    active.key.set('ride');
    store = TestBed.inject(AdminNotificationsStore);
    store.refresh();
    expect(api.requests[0].platform).toBe('ride');
    expect(countCalls[0]).toEqual(['ride']);
  });

  it("keeps another platform's live notification out of the inbox, re-reads the count, still pops up", () => {
    active.key.set('lfeen');
    store = TestBed.inject(AdminNotificationsStore);
    receive(event('sos', 'RideSosReported'));
    expect(store.items().length).toBe(0);
    expect(store.unreadCount()).not.toBe(99);
    expect(countCalls.length).toBe(1);
    expect(toastr.info).toHaveBeenCalled();

    receive(event('c1', COMPLAINT));
    expect(store.items().map(n => n.id)).toEqual(['c1']);
  });

  it('uses the server platform field when present', () => {
    expect(notificationPlatform({ type: 'SupportTicketCreated', platform: 'ride' })).toBe('ride');
    expect(notificationPlatform({ type: 'RideTripCancelled' })).toBe('ride');
    expect(notificationPlatform({ type: 'ComplaintCreated' })).toBe('lfeen');
  });
});
