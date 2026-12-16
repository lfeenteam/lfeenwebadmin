import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import * as signalR from '@microsoft/signalr';
import { Subscription, firstValueFrom } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ToastrService } from 'ngx-toastr';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from './login/login.service';
import { ENDLESS_HUB_RETRY, hubRetryDelay } from './hub-retry.util';
import { AdminNotificationsService } from './admin-notifications.service';
import {
  AdminNotification,
  AdminNotificationRealtimeEvent,
} from '../interfaces/admin-notification.model';

const PAGE_SIZE = 20;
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

  refresh(): void {
    this.refreshFirstPage();
    if (this.categoryTypes) this.refreshCategory();
    this.refreshUnreadCount();
  }

  /** Switches the category feed to these types (page 1), or stops it with null. */
  setCategoryTypes(types: string[] | null): void {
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
    if (this.categoryTypes) this.refreshCategory();
  }

  loadMoreCategory(): void {
    const types = this.categoryTypes;
    if (!types || this.categoryLoadingMore() || this.categoryLoading() || !this.categoryHasMore()) return;
    this.categoryLoadingMore.set(true);
    this.categoryLoadMoreError.set(false);
    const shown = this.categoryItems().length;
    const page = nextPageFor(shown, this.categoryStalled);
    this.categoryMoreSub = this.api
      .getNotifications({ page, pageSize: PAGE_SIZE, types })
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
        },
        error: () => {
          this.categoryLoadingMore.set(false);
          this.categoryLoadMoreError.set(true);
        },
      });
  }

  refreshUnreadCount(): void {
    this.countSub?.unsubscribe();
    // On failure the last known badge stays; the next reconnect/focus retries.
    this.countSub = this.api.getUnreadCount().subscribe({
      next: res => {
        this.unreadCount.set(res.unreadCount);
        this.countFailed = false;
      },
      error: () => (this.countFailed = true),
    });
  }

  loadMore(): void {
    if (this.loadingMore() || this.loading() || !this.hasMore()) return;
    this.loadingMore.set(true);
    this.loadMoreError.set(false);
    const shown = this.items().length;
    const page = nextPageFor(shown, this.stalled);
    this.loadMoreSub = this.api.getNotifications({ page, pageSize: PAGE_SIZE }).subscribe({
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
      },
      error: () => {
        this.loadingMore.set(false);
        this.loadMoreError.set(true);
      },
    });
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

  async markAllAsRead(): Promise<boolean> {
    if (this.markingAll()) return false;
    this.markingAll.set(true);
    try {
      await firstValueFrom(this.api.markAllAsRead());
      const readAt = new Date().toISOString();
      const markRead = (list: AdminNotification[]) => list.map(n => (n.isRead ? n : { ...n, isRead: true, readAt }));
      this.items.update(markRead);
      this.categoryItems.update(markRead);
      this.unreadCount.set(0);
      return true;
    } catch {
      return false;
    } finally {
      this.markingAll.set(false);
    }
  }

  /** Resolves false only on a real failure; a 404 means it's already gone, so it's dropped locally too. */
  async delete(id: string): Promise<boolean> {
    try {
      await firstValueFrom(this.api.delete(id));
    } catch (err) {
      if (!(err instanceof HttpErrorResponse && err.status === 404)) return false;
    }
    // Gone on the server either way (a 404 too), so both totals drop. The "all" feed holds
    // every type, so it always counts; a category feed only when the item was in it or is of its types.
    const item = this.items().find(n => n.id === id);
    const inCategory =
      this.categoryItems().some(n => n.id === id) || (!!item && !!this.categoryTypes?.includes(item.type));
    this.items.update(list => list.filter(n => n.id !== id));
    this.categoryItems.update(list => list.filter(n => n.id !== id));
    this.totalCount.update(c => Math.max(0, c - 1));
    if (inCategory) this.categoryTotalCount.update(c => Math.max(0, c - 1));
    this.refreshUnreadCount();
    return true;
  }

  private receive(event: AdminNotificationRealtimeEvent): void {
    const item = fromRealtime(event, this.lang);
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
    if (event.showBrowserAlert && this.browserAlertsEnabled()) {
      this.toastr.info(item.body, item.title);
    }
  }

  private refreshFirstPage(): void {
    this.listSub?.unsubscribe();
    this.loadMoreSub?.unsubscribe();
    this.loadingMore.set(false);
    this.liveDuringRefresh = [];
    this.loading.set(true);
    this.listError.set(false);

    this.listSub = this.api.getNotifications({ page: 1, pageSize: PAGE_SIZE }).subscribe({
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

  private refreshCategory(): void {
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
    this.categorySub = this.api.getNotifications({ page: 1, pageSize: PAGE_SIZE, types }).subscribe({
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
    this.setCategoryTypes(null);
    this.countFailed = false;
    this.browserAlertsEnabled.set(true);
    this.items.set([]);
    this.unreadCount.set(0);
    this.totalCount.set(0);
    this.stalled = null;
    this.loading.set(false);
    this.loadingMore.set(false);
    this.markingAll.set(false);
    this.listError.set(false);
    this.loadMoreError.set(false);
    this.forbidden.set(false);
    this.initialized.set(false);
  }
}
