import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import * as signalR from '@microsoft/signalr';
import { Observable, Subscription, firstValueFrom, forkJoin, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ToastrService } from 'ngx-toastr';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from './login/login.service';
import { ENDLESS_HUB_RETRY, hubRetryDelay } from './hub-retry.util';
import { AdminNotificationsService } from './admin-notifications.service';
import { ActivePlatform, PlatformKey } from './platform.service';
import { RIDE_SOS_NOTIFICATION_TYPE, RideSosAlertService } from '../apps/ride/services/ride-sos-alert.service';
import {
  AdminNotification,
  AdminNotificationList,
  AdminNotificationQuery,
  AdminNotificationRealtimeEvent,
  notificationPlatform,
} from '../interfaces/admin-notification.model';

export const NOTIFICATIONS_PAGE_SIZE = 20;
const PAGE_SIZE = NOTIFICATIONS_PAGE_SIZE;
/** BUG-4517: the most "show older" pages a reopened list brings back at once (?pages=). */
export const MAX_RESTORED_NOTIFICATION_PAGES = 10;

function clampPages(pages: number): number {
  return Number.isInteger(pages) && pages > 1 ? Math.min(pages, MAX_RESTORED_NOTIFICATION_PAGES) : 1;
}
// Coming back to a tab hidden longer than this refreshes page 1 + unread count,
// since the browser may have throttled or dropped the hub connection meanwhile.
const STALE_AFTER_HIDDEN_MS = 2 * 60 * 1000;

/** A page request that added nothing new, remembered with the list length it was made at. */
interface StalledPage {
  page: number;
  shown: number;
}

/**
 * BUG-3707: the page to ask for when a feed already shows `shown` items. The list length is
 * the server offset of the next item (deletes shrink both, live items grow both), so asking
 * page+1 after a delete would skip the items that slid up into the loaded pages. The page that
 * holds position `shown` starts at or before it, so nothing is skipped and the overlap is dropped
 * by the id dedupe; it also ends past it, so every request brings at least one new item.
 * If the same request already came back with nothing new (list out of step with the server,
 * e.g. a delete in another tab), it moves on to the next page instead of repeating it.
 */
function nextPageFor(shown: number, stalled: StalledPage | null): number {
  const page = Math.floor(shown / PAGE_SIZE) + 1;
  return stalled && stalled.shown === shown && stalled.page >= page ? stalled.page + 1 : page;
}

function fromRealtime(event: AdminNotificationRealtimeEvent, lang: string): AdminNotification {
  const ar = lang === 'ar';
  return {
    id: event.id,
    type: event.type,
    title: ar ? event.titleAr : event.titleEn,
    body: ar ? event.bodyAr : event.bodyEn,
    isRead: event.isRead,
    readAt: null,
    createdAt: event.createdAt,
    referenceId: event.referenceId,
    referenceType: event.referenceType,
    ...(event.platform ? { platform: event.platform } : {}),
  };
}

/**
 * Per-admin notification inbox. REST is the source of truth; SignalR only
 * delivers live hints and never replays what was missed, so every
 * (re)connect, focus-after-suspension, and language switch re-reads page 1
 * and the unread count from the API.
 */
@Injectable({
  providedIn: 'root'
})
export class AdminNotificationsStore {
  private api = inject(AdminNotificationsService);
  private loginService = inject(LoginService);
  private settings = inject(CoreService);
  private toastr = inject(ToastrService);
  /** TAS-3677: the open platform (null while the platforms are off: every notification, as before). */
  private activePlatform = inject(ActivePlatform);
  private platform: PlatformKey | null = this.activePlatform.key();
  /** TAS-3659: a new Lfeen Ride SOS report rings an alarm and opens its page from the pop-up. */
  private sosAlert = inject(RideSosAlertService);

  /**
   * Local mirror of the admin's browser.realtime switch. The server already decides
   * per event via showBrowserAlert; this only lets the profile page stop alerts in the
   * current tab right away, before the next event reflects the change.
   */
  readonly browserAlertsEnabled = signal(true);

  readonly items = signal<AdminNotification[]>([]);
  readonly unreadCount = signal(0);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly markingAll = signal(false);
  /** BUG-5327: ids with a DELETE in flight, so a second click on the same item sends nothing. */
  private readonly deletingIdsSig = signal<ReadonlySet<string>>(new Set());
  readonly deletingIds = this.deletingIdsSig.asReadonly();
  readonly listError = signal(false);
  readonly loadMoreError = signal(false);
  readonly forbidden = signal(false);
  readonly initialized = signal(false);

  // Server total, kept in step locally (−1 per delete, +1 per live item) so "show older"
  // stays right between requests.
  private readonly totalCount = signal(0);
  private stalled: StalledPage | null = null;
  readonly hasMore = computed(() => this.items().length < this.totalCount());

  /**
   * Category tab feed (notifications page): its own list, filtered by the tab's types on
   * the server and paged separately, so older items of a rare type are reachable. Kept
   * apart from `items`, which the header dropdown shows as the latest of every type.
   */
  readonly categoryItems = signal<AdminNotification[]>([]);
  readonly categoryLoading = signal(false);
  readonly categoryLoadingMore = signal(false);
  readonly categoryListError = signal(false);
  readonly categoryLoadMoreError = signal(false);
  private readonly categoryTotalCount = signal(0);
  private categoryStalled: StalledPage | null = null;
  readonly categoryHasMore = computed(() => this.categoryItems().length < this.categoryTotalCount());
  private categoryTypes: string[] | null = null;
  private categorySub: Subscription | null = null;
  private categoryMoreSub: Subscription | null = null;
  private liveDuringCategoryRefresh: AdminNotification[] = [];

  private connection: signalR.HubConnection | null = null;
  private listSub: Subscription | null = null;
  private loadMoreSub: Subscription | null = null;
  private countSub: Subscription | null = null;
  // Live items that arrive while a page-1 refresh is in flight; merged back in
  // so a response computed just before the event doesn't drop them.
  private liveDuringRefresh: AdminNotification[] = [];
  private lang = this.settings.getLanguage() || 'ar';
  private hiddenAt: number | null = null;
  private countFailed = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private restartAttempt = 0;
  // BUG-4517: pages the "all" feed's next first-page load brings, asked for before the inbox's
  // first load (a reload on ?pages=N while the hub is still starting). Used once.
  private pendingFirstPages = 1;
  // Same for the category feed: a tab restored before the first load keeps its pages when the
  // shell's first refresh() re-reads it.
  private pendingCategoryPages = 1;

  constructor() {
    this.loginService.loggingOut$.subscribe(() => this.disconnect());

    // REST items only carry the requested language, so a switch reloads them.
    effect(() => {
      const lang = this.settings.getOptionsSignal()().language;
      untracked(() => {
        if (lang === this.lang) return;
        this.lang = lang;
        if (this.connection) this.refresh();
      });
    });

    // TAS-3677: each platform has its own inbox and bell count; switching re-reads them.
    effect(() => {
      const platform = this.activePlatform.key();
      untracked(() => {
        if (platform === this.platform) return;
        this.platform = platform;
        if (this.connection) this.refresh();
      });
    });

    document.addEventListener('visibilitychange', () => this.onVisibilityChange());
    // BUG-4027: back online → restart a closed hub right away (a reconnecting one carries on by itself).
    window.addEventListener('online', () => this.restart());
  }

  connect(): void {
    if (this.connection) return;

    const connection = new signalR.HubConnectionBuilder()
      .withUrl(`${environment.apiBaseUrl}/hubs/notifications`, {
        accessTokenFactory: () => this.loginService.getToken() ?? '',
      })
      .withAutomaticReconnect(ENDLESS_HUB_RETRY)
      .configureLogging(signalR.LogLevel.Warning)
      .build();

    connection.on('ReceiveNotification', (event: AdminNotificationRealtimeEvent) => this.receive(event));
    connection.onreconnected(() => this.refresh());
    // BUG-4027: an unexpected close (disconnect() clears this.connection first) gets restarted.
    connection.onclose(() => {
      if (this.connection === connection) this.scheduleRestart();
    });

    this.connection = connection;
    this.restartAttempt = 0;
    this.lang = this.settings.getLanguage() || 'ar';

    // Hub first, then REST, to shrink the window where an event could be created
    // between loading the list and listening. A failed hub start is non-blocking:
    // the REST inbox still works without live delivery.
    connection
      .start()
      .then(() => (this.restartAttempt = 0))
      .catch(() => {
        if (this.connection === connection) this.scheduleRestart();
      })
      .finally(() => {
        if (this.connection === connection) this.refresh();
      });
  }

  disconnect(): void {
    this.clearRestartTimer();
    this.restartAttempt = 0;
    const connection = this.connection;
    this.connection = null;
    if (connection) {
      connection.off('ReceiveNotification');
      connection.stop().catch(() => undefined);
    }
    this.reset();
  }

  /** `firstPages` (BUG-4517): how many pages the "all" feed comes back with — the notifications
   * page passes its ?pages= so Back / reload keep the older ones it had loaded. */
  refresh(firstPages = 1, categoryPages = 1): void {
    this.refreshFirstPage(firstPages);
    if (this.categoryTypes) this.refreshCategory(categoryPages);
    this.refreshUnreadCount();
  }

  /**
   * BUG-4517: the "all" feed should show this many pages. Before the inbox's first load the
   * request is kept for it (or the in-flight one is redone with them); after, page 1..N is re-read.
   */
  restoreFirstPages(pages: number): void {
    const n = clampPages(pages);
    if (n === 1) return;
    if (this.initialized() || this.listSub) this.refreshFirstPage(n);
    else this.pendingFirstPages = n;
  }

  /** Switches the category feed to these types (pages 1..`pages`, BUG-4517), or stops it with null. */
  setCategoryTypes(types: string[] | null, pages = 1): void {
    this.categoryTypes = types?.length ? types : null;
    this.categorySub?.unsubscribe();
    this.categoryMoreSub?.unsubscribe();
    this.categorySub = this.categoryMoreSub = null;
    this.liveDuringCategoryRefresh = [];
    this.categoryItems.set([]);
    this.categoryTotalCount.set(0);
    this.categoryStalled = null;
    this.categoryLoading.set(false);
    this.categoryLoadingMore.set(false);
    this.categoryListError.set(false);
    this.categoryLoadMoreError.set(false);
    this.pendingCategoryPages = 1;
    if (this.categoryTypes) {
      this.refreshCategory(pages);
      if (!this.initialized()) this.pendingCategoryPages = clampPages(pages);
    }
  }

  /** Resolves true once a page came back (BUG-4517: the page then counts it in ?pages=). */
  loadMoreCategory(): Promise<boolean> {
    const types = this.categoryTypes;
    if (!types || this.categoryLoadingMore() || this.categoryLoading() || !this.categoryHasMore()) {
      return Promise.resolve(false);
    }
    let settle!: (ok: boolean) => void;
    const done = new Promise<boolean>(resolve => (settle = resolve));
    this.categoryLoadingMore.set(true);
    this.categoryLoadMoreError.set(false);
    const shown = this.categoryItems().length;
    const page = nextPageFor(shown, this.categoryStalled);
    this.categoryMoreSub = this.api
      .getNotifications(this.withPlatform({ page, pageSize: PAGE_SIZE, types }))
      .subscribe({
        next: res => {
          const before = this.categoryItems().length;
          this.categoryItems.update(list => {
            const ids = new Set(list.map(n => n.id));
            return [...list, ...res.items.filter(n => !ids.has(n.id))];
          });
          this.categoryStalled = this.categoryItems().length === before ? { page, shown } : null;
          this.categoryTotalCount.set(res.totalCount);
          this.categoryLoadingMore.set(false);
          settle(true);
        },
        error: () => {
          this.categoryLoadingMore.set(false);
          this.categoryLoadMoreError.set(true);
          settle(false);
        },
      });
    // Cancelled by a tab switch / refresh: nothing was added.
    this.categoryMoreSub.add(() => settle(false));
    return done;
  }

  refreshUnreadCount(): void {
    this.countSub?.unsubscribe();
    // On failure the last known badge stays; the next reconnect/focus retries.
    const count$ = this.platform ? this.api.getUnreadCount(this.platform) : this.api.getUnreadCount();
    this.countSub = count$.subscribe({
      next: res => {
        this.unreadCount.set(res.unreadCount);
        this.countFailed = false;
      },
      error: () => (this.countFailed = true),
    });
  }

  /** Resolves true once a page came back (BUG-4517: the page then counts it in ?pages=). */
  loadMore(): Promise<boolean> {
    if (this.loadingMore() || this.loading() || !this.hasMore()) return Promise.resolve(false);
    let settle!: (ok: boolean) => void;
    const done = new Promise<boolean>(resolve => (settle = resolve));
    this.loadingMore.set(true);
    this.loadMoreError.set(false);
    const shown = this.items().length;
    const page = nextPageFor(shown, this.stalled);
    this.loadMoreSub = this.api.getNotifications(this.withPlatform({ page, pageSize: PAGE_SIZE })).subscribe({
      next: res => {
        // The page is picked by offset (see nextPageFor), so its start can repeat items
        // already shown — dedupe by id.
        const before = this.items().length;
        this.items.update(list => {
          const ids = new Set(list.map(n => n.id));
          return [...list, ...res.items.filter(n => !ids.has(n.id))];
        });
        this.stalled = this.items().length === before ? { page, shown } : null;
        this.totalCount.set(res.totalCount);
        this.loadingMore.set(false);
        settle(true);
      },
      error: () => {
        this.loadingMore.set(false);
        this.loadMoreError.set(true);
        settle(false);
      },
    });
    this.loadMoreSub.add(() => settle(false));
    return done;
  }

  /** Optimistic; on failure the item reverts and the count is re-read from the server. */
  markAsRead(id: string): void {
    const item = this.items().find(n => n.id === id) ?? this.categoryItems().find(n => n.id === id);
    if (!item || item.isRead) return;

    this.patchItem(id, { isRead: true, readAt: new Date().toISOString() });
    this.unreadCount.update(c => Math.max(0, c - 1));

    this.api.markAsRead(id).subscribe({
      error: () => {
        this.patchItem(id, { isRead: false, readAt: null });
        this.refreshUnreadCount();
      },
    });
  }

  /**
   * `types` (BUG-4518): a category tab marks only its own types read; the other categories stay
   * unread and the bell is re-read from the server. No types = every notification, as before.
   */
  async markAllAsRead(types?: readonly string[]): Promise<boolean> {
    if (this.markingAll()) return false;
    this.markingAll.set(true);
    const only = types?.length ? new Set(types) : null;
    try {
      await firstValueFrom(only ? this.api.markAllAsRead([...only]) : this.api.markAllAsRead());
      const readAt = new Date().toISOString();
      const flipped = new Set<string>();
      const markRead = (list: AdminNotification[]) =>
        list.map(n => {
          if (n.isRead || (only && !only.has(n.type))) return n;
          flipped.add(n.id);
          return { ...n, isRead: true, readAt };
        });
      this.items.update(markRead);
      this.categoryItems.update(markRead);
      if (only) {
        // Only part of the inbox was read: drop what we saw flip right away, then take the server's
        // count (the tab may hold unread items on pages not loaded yet, and it is per platform).
        this.unreadCount.update(c => Math.max(0, c - flipped.size));
        this.refreshUnreadCount();
      } else {
        this.unreadCount.set(0);
      }
      return true;
    } catch {
      return false;
    } finally {
      this.markingAll.set(false);
    }
  }

  /** Resolves false only on a real failure; a 404 means it's already gone, so it's dropped locally too. */
  async delete(id: string): Promise<boolean> {
    // BUG-5327: one DELETE per item at a time; a repeat click while it runs is ignored (no request, no toast).
    if (this.deletingIdsSig().has(id)) return true;
    this.deletingIdsSig.update(set => new Set(set).add(id));
    try {
      try {
        await firstValueFrom(this.api.delete(id));
      } catch (err) {
        if (!(err instanceof HttpErrorResponse && err.status === 404)) return false;
      }
      // Gone on the server either way (a 404 too), so both totals drop. The "all" feed holds
      // every type, so it always counts; a category feed only when the item was in it or is of its types.
      const item = this.items().find(n => n.id === id);
      const inCategoryList = this.categoryItems().some(n => n.id === id);
      // BUG-5327: already dropped locally (an earlier delete of the same id) → the totals were
      // lowered then; lowering them again would hide "show older" one item too early.
      if (!item && !inCategoryList) return true;
      const inCategory = inCategoryList || (!!item && !!this.categoryTypes?.includes(item.type));
      this.items.update(list => list.filter(n => n.id !== id));
      this.categoryItems.update(list => list.filter(n => n.id !== id));
      this.totalCount.update(c => Math.max(0, c - 1));
      if (inCategory) this.categoryTotalCount.update(c => Math.max(0, c - 1));
      this.refreshUnreadCount();
      return true;
    } finally {
      this.deletingIdsSig.update(set => {
        const next = new Set(set);
        next.delete(id);
        return next;
      });
    }
  }

  private receive(event: AdminNotificationRealtimeEvent): void {
    const item = fromRealtime(event, this.lang);

    // TAS-3659: an SOS rings whatever platform is open (the sound has its own switch on the SOS page).
    if (event.type === RIDE_SOS_NOTIFICATION_TYPE) this.sosAlert.reported();

    // TAS-3677: another platform's notification stays out of this platform's inbox, and the
    // event's unreadCount covers every platform, so this platform's count is re-read instead.
    // The pop-up still shows (e.g. an SOS reported while the admin is in Lfeen).
    if (this.platform && notificationPlatform(event) !== this.platform) {
      this.refreshUnreadCount();
      this.popUp(event, item);
      return;
    }

    // Same event can reach us via REST and SignalR, or across tabs — id is the only safe key.
    // A new item also pushes everything down on the server, so the total grows with it.
    if (!this.items().some(n => n.id === item.id)) {
      this.items.update(list => [item, ...list]);
      this.totalCount.update(c => c + 1);
    }
    if (this.listSub) this.liveDuringRefresh.push(item);
    if (this.categoryTypes?.includes(item.type)) {
      if (!this.categoryItems().some(n => n.id === item.id)) {
        this.categoryItems.update(list => [item, ...list]);
        this.categoryTotalCount.update(c => c + 1);
      }
      if (this.categorySub) this.liveDuringCategoryRefresh.push(item);
    }
    this.unreadCount.set(event.unreadCount);

    // Inbox + badge always update; only the pop-up honours the flag. Missing flag
    // (older backend) keeps the alert off, matching the behaviour before it existed.
    this.popUp(event, item);
  }

  /**
   * The pop-up, when the event and this tab allow it. An SOS stays longer, has a close button and
   * opens the report when clicked (TAS-3659); every other type shows exactly as before.
   */
  private popUp(event: AdminNotificationRealtimeEvent, item: AdminNotification): void {
    if (!event.showBrowserAlert || !this.browserAlertsEnabled()) return;
    if (event.type !== RIDE_SOS_NOTIFICATION_TYPE) {
      this.toastr.info(item.body, item.title);
      return;
    }
    const toast = this.toastr.info(item.body, item.title, { timeOut: 20_000, extendedTimeOut: 10_000, closeButton: true });
    toast?.onTap?.subscribe(() => this.sosAlert.open(event.referenceId, this.lang));
  }

  /**
   * Pages 1..`pages` of a feed as one list (BUG-4517). One page asks exactly as before; more
   * ask each page of the usual size together (no pageSize the API might cap), newest first.
   */
  private fetchFirstPages(pages: number, types?: string[]): Observable<AdminNotificationList> {
    const query = (page: number) =>
      this.withPlatform(types ? { page, pageSize: PAGE_SIZE, types } : { page, pageSize: PAGE_SIZE });
    if (pages <= 1) return this.api.getNotifications(query(1));
    const requests = Array.from({ length: pages }, (_, i) => this.api.getNotifications(query(i + 1)));
    return forkJoin(requests).pipe(
      map(results => {
        const seen = new Set<string>();
        const items: AdminNotification[] = [];
        for (const res of results) {
          for (const n of res.items) {
            if (seen.has(n.id)) continue;
            seen.add(n.id);
            items.push(n);
          }
        }
        // The last answer is the freshest total; "show older" goes on from the list length.
        return { ...results[results.length - 1], items, page: 1 };
      }),
    );
  }

  private refreshFirstPage(pages = 1): void {
    this.listSub?.unsubscribe();
    this.loadMoreSub?.unsubscribe();
    this.loadingMore.set(false);
    this.liveDuringRefresh = [];
    this.loading.set(true);
    this.listError.set(false);
    const n = Math.max(clampPages(pages), this.pendingFirstPages);
    this.pendingFirstPages = 1;

    this.listSub = this.fetchFirstPages(n).subscribe({
      next: res => {
        const ids = new Set(res.items.map(n => n.id));
        const missed = this.liveDuringRefresh.filter(n => !ids.has(n.id));
        this.items.set([...missed, ...res.items]);
        // Live items the response missed were created after it was counted.
        this.totalCount.set(res.totalCount + missed.length);
        this.stalled = null;
        this.forbidden.set(false);
        this.finishRefresh();
      },
      error: (err: HttpErrorResponse) => {
        // Keep whatever is already on screen and surface a retry state instead.
        if (err.status === 403) this.forbidden.set(true);
        else this.listError.set(true);
        this.finishRefresh();
      },
    });
  }

  private refreshCategory(pages = 1): void {
    const types = this.categoryTypes;
    if (!types) return;
    this.categorySub?.unsubscribe();
    this.categoryMoreSub?.unsubscribe();
    this.categoryLoadingMore.set(false);
    this.liveDuringCategoryRefresh = [];
    this.categoryLoading.set(true);
    this.categoryListError.set(false);

    const done = () => {
      this.categorySub = null;
      this.liveDuringCategoryRefresh = [];
      this.categoryLoading.set(false);
    };
    const n = Math.max(clampPages(pages), this.pendingCategoryPages);
    this.pendingCategoryPages = 1;
    this.categorySub = this.fetchFirstPages(n, types).subscribe({
      next: res => {
        const ids = new Set(res.items.map(n => n.id));
        const missed = this.liveDuringCategoryRefresh.filter(n => !ids.has(n.id));
        this.categoryItems.set([...missed, ...res.items]);
        this.categoryTotalCount.set(res.totalCount + missed.length);
        this.categoryStalled = null;
        done();
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 403) this.forbidden.set(true);
        else this.categoryListError.set(true);
        done();
      },
    });
  }

  private finishRefresh(): void {
    this.listSub = null;
    this.liveDuringRefresh = [];
    this.loading.set(false);
    this.initialized.set(true);
  }

  private onVisibilityChange(): void {
    if (document.visibilityState === 'hidden') {
      this.hiddenAt = Date.now();
      return;
    }
    const hiddenFor = this.hiddenAt ? Date.now() - this.hiddenAt : 0;
    this.hiddenAt = null;
    const connection = this.connection;
    if (!connection) return;

    // A closed hub (failed start / unexpected close) comes back on focus without waiting
    // for the next scheduled retry.
    if (connection.state === signalR.HubConnectionState.Disconnected) {
      this.clearRestartTimer();
      connection
        .start()
        .then(() => (this.restartAttempt = 0))
        .catch(() => {
          if (this.connection === connection) this.scheduleRestart();
        })
        .finally(() => {
          if (this.connection === connection) this.refresh();
        });
    } else if (hiddenFor > STALE_AFTER_HIDDEN_MS || this.listError() || this.categoryListError()) {
      this.refresh();
    } else if (this.countFailed) {
      this.refreshUnreadCount();
    }
  }

  /** Starts a fully closed hub again (scheduled retry / back online); re-reads the inbox only
   * once it's live, so an offline laptop doesn't hit the API every retry. */
  private restart(): void {
    const connection = this.connection;
    if (!connection || connection.state !== signalR.HubConnectionState.Disconnected) return;
    this.clearRestartTimer();
    connection
      .start()
      .then(() => {
        if (this.connection !== connection) return;
        this.restartAttempt = 0;
        this.refresh();
      })
      .catch(() => {
        if (this.connection === connection) this.scheduleRestart();
      });
  }

  private scheduleRestart(): void {
    if (this.restartTimer || !this.connection) return;
    const delay = hubRetryDelay(this.restartAttempt++);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.restart();
    }, delay);
  }

  private clearRestartTimer(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  /** TAS-3677: adds the open platform to a query; with the platforms off the query is unchanged. */
  private withPlatform<T extends AdminNotificationQuery>(query: T): T {
    return this.platform ? { ...query, platform: this.platform } : query;
  }

  private patchItem(id: string, patch: Partial<AdminNotification>): void {
    const apply = (list: AdminNotification[]) => list.map(n => (n.id === id ? { ...n, ...patch } : n));
    this.items.update(apply);
    this.categoryItems.update(apply);
  }

  private reset(): void {
    this.listSub?.unsubscribe();
    this.loadMoreSub?.unsubscribe();
    this.countSub?.unsubscribe();
    this.listSub = this.loadMoreSub = this.countSub = null;
    this.liveDuringRefresh = [];
    this.pendingFirstPages = 1;
    this.setCategoryTypes(null); // also clears pendingCategoryPages
    this.countFailed = false;
    this.browserAlertsEnabled.set(true);
    this.items.set([]);
    this.unreadCount.set(0);
    this.totalCount.set(0);
    this.stalled = null;
    this.loading.set(false);
    this.loadingMore.set(false);
    this.markingAll.set(false);
    this.deletingIdsSig.set(new Set());
    this.listError.set(false);
    this.loadMoreError.set(false);
    this.forbidden.set(false);
    this.initialized.set(false);
  }
}
