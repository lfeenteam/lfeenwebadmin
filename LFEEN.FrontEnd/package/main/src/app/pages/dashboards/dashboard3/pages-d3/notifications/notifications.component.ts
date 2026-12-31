import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { skip } from 'rxjs';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { CoreService } from 'src/app/services/core.service';
import {
  AdminNotificationsStore,
  MAX_RESTORED_NOTIFICATION_PAGES,
  NOTIFICATIONS_PAGE_SIZE,
} from '../../services/admin-notifications-store.service';
import { NotificationNavigator } from '../../services/notification-navigator.service';
import { isNewTabGesture } from 'src/app/services/row-link.service';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';
import { AdminNotification, NotificationCategory } from '../../interfaces/admin-notification.model';
import {
  NOTIFICATION_CATEGORIES,
  categoryFromQuery,
  iconOf,
  isKnownType,
  relativeTime,
  severityOf,
  typesOf,
} from './notification-presentation';

/** ?pages= as a page count: 1 when missing or invalid, capped like the store restores. */
function pagesFromQuery(value: string | null): number {
  const pages = Number(value);
  return Number.isInteger(pages) && pages > 1 ? Math.min(pages, MAX_RESTORED_NOTIFICATION_PAGES) : 1;
}

@Component({
  selector: 'app-notifications',
  standalone: true,
  imports: [CommonModule, TranslateModule, MaterialModule, TablerIconsModule, RovingFocusDirective],
  templateUrl: './notifications.component.html',
  styleUrl: './notifications.component.scss',
})
export class NotificationsComponent implements OnInit {
  readonly store = inject(AdminNotificationsStore);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private settings = inject(CoreService);
  private destroyRef = inject(DestroyRef);
  private navigator = inject(NotificationNavigator);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  /** The notification whose unit/property is being looked up before navigating. */
  readonly openingId = this.navigator.openingId;

  readonly categories = NOTIFICATION_CATEGORIES;
  readonly activeCategory = signal<NotificationCategory>('all');

  private readonly lang = computed(() => this.settings.getOptionsSignal()().language);
  readonly currentDir = computed(() => (this.lang() === 'en' ? 'ltr' : 'rtl'));

  // Ticks once a minute so "5 minutes ago" labels stay current while the page is open.
  private readonly now = signal(Date.now());

  // "All" shows the shared inbox; a category tab shows the store's category feed, which
  // the server filters by the tab's types and pages on its own (BUG-2732).
  private readonly isAll = computed(() => this.activeCategory() === 'all');
  readonly visibleNotifications = computed(() => (this.isAll() ? this.store.items() : this.store.categoryItems()));
  readonly listLoading = computed(() =>
    this.isAll() ? !this.store.initialized() && this.store.loading() : this.store.categoryLoading() && this.store.categoryItems().length === 0,
  );
  readonly listError = computed(() => (this.isAll() ? this.store.listError() : this.store.categoryListError()));
  readonly hasMore = computed(() => (this.isAll() ? this.store.hasMore() : this.store.categoryHasMore()));
  readonly loadingMore = computed(() => (this.isAll() ? this.store.loadingMore() : this.store.categoryLoadingMore()));
  readonly loadMoreError = computed(() => (this.isAll() ? this.store.loadMoreError() : this.store.categoryLoadMoreError()));

  ngOnInit(): void {
    // BUG-4517: the tab and the "show older" pages live in the URL (?tab=reviews&pages=2),
    // so Back from an opened notification or a reload brings the same list back.
    const { category, pages } = this.readQuery(this.route.snapshot.queryParamMap);
    this.activeCategory.set(category);
    const allPages = category === 'all' ? pages : 1;
    // Before the first load the shell's connect() already triggers the refresh; it then
    // brings the pages asked for here.
    if (this.store.initialized()) this.store.refresh(allPages);
    else this.store.restoreFirstPages(allPages);
    if (category !== 'all') this.store.setCategoryTypes(typesOf(category), pages);

    // A URL change made elsewhere while this page stays open (e.g. Back/Forward, an edited link).
    // Our own writes carry the tab already shown, so they change nothing here.
    this.route.queryParamMap.pipe(skip(1), takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const next = this.readQuery(params);
      if (next.category === this.activeCategory()) return;
      this.activeCategory.set(next.category);
      if (next.category === 'all') {
        this.store.setCategoryTypes(null);
        this.store.restoreFirstPages(next.pages);
      } else {
        this.store.setCategoryTypes(typesOf(next.category), next.pages);
      }
    });

    const timer = setInterval(() => this.now.set(Date.now()), 60_000);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      // Nothing shows the category feed off this page, so stop refreshing it.
      this.store.setCategoryTypes(null);
    });
  }

  setCategory(category: NotificationCategory): void {
    if (category === this.activeCategory()) return;
    this.activeCategory.set(category);
    this.store.setCategoryTypes(category === 'all' ? null : typesOf(category));
    // A tab starts on its first page, so the previous tab's ?pages= goes too.
    this.writeQuery({ tab: category === 'all' ? null : category, pages: null });
  }

  loadMore(): void {
    const category = this.activeCategory();
    const request = this.isAll() ? this.store.loadMore() : this.store.loadMoreCategory();
    void Promise.resolve(request).then(ok => {
      // Only a page that came back for the tab still shown counts.
      if (!ok || category !== this.activeCategory()) return;
      // Pages the list now spans (deletes, live items and refreshes keep it honest).
      const pages = Math.min(
        Math.ceil(this.visibleNotifications().length / NOTIFICATIONS_PAGE_SIZE),
        MAX_RESTORED_NOTIFICATION_PAGES,
      );
      this.writeQuery({ pages: pages > 1 ? pages : null });
    });
  }

  private readQuery(params: ParamMap): { category: NotificationCategory; pages: number } {
    return { category: categoryFromQuery(params.get('tab')), pages: pagesFromQuery(params.get('pages')) };
  }

  /** Mirrors the list's view into the URL without a history entry, like the other list tabs. */
  private writeQuery(queryParams: Record<string, string | number | null>): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  open(item: AdminNotification, event?: Event): void {
    // auxclick also fires for the right button: only the middle one opens a tab.
    if (event instanceof MouseEvent && event.button > 1) return;
    // Ctrl/⌘+click or a middle click: open it in a new tab and stay here (BUG-4026).
    if (isNewTabGesture(event)) {
      this.navigator.openInNewTab(item);
      return;
    }
    // Shared with the header's notifications dropdown (mark read → resolve → navigate).
    this.navigator.open(item);
  }

  async remove(item: AdminNotification, event: Event): Promise<void> {
    event.stopPropagation();
    if (this.store.deletingIds().has(item.id)) return; // BUG-5327: a DELETE for it is already running
    const ok = await this.store.delete(item.id);
    if (!ok) this.toastr.error(this.translate.instant('d3.toast.errorOp'));
  }

  async markAllAsRead(): Promise<void> {
    // BUG-4518: inside a tab only that tab's notifications are marked; «الكل» marks everything.
    const category = this.activeCategory();
    const ok = await this.store.markAllAsRead(category === 'all' ? undefined : typesOf(category));
    if (!ok) this.toastr.error(this.translate.instant('d3.toast.errorOp'));
  }

  retry(): void {
    // Retrying a reopened list (?pages=N) brings its N pages again, not page 1 only.
    const pages = pagesFromQuery(this.route.snapshot.queryParamMap.get('pages'));
    if (this.isAll()) this.store.refresh(pages);
    else this.store.refresh(1, pages);
  }

  typeLabelKey(type: string): string {
    return isKnownType(type) ? `d3.notifications.types.${type}` : 'd3.notifications.types.default';
  }

  iconName(type: string): string {
    return iconOf(type);
  }

  severityClass(type: string): string {
    return `severity-${severityOf(type)}`;
  }

  timeLabel(item: AdminNotification): string {
    return relativeTime(item.createdAt, this.lang(), this.now());
  }

  hasDestination(item: AdminNotification): boolean {
    return this.navigator.hasDestination(item);
  }
}
