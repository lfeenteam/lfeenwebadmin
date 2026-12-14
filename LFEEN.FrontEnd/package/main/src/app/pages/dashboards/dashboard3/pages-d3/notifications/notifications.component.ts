import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { CoreService } from 'src/app/services/core.service';
import { AdminNotificationsStore } from '../../services/admin-notifications-store.service';
import { NotificationNavigator } from '../../services/notification-navigator.service';
import { isNewTabGesture } from 'src/app/services/row-link.service';
import { AdminNotification, NotificationCategory } from '../../interfaces/admin-notification.model';
import {
  NOTIFICATION_CATEGORIES,
  iconOf,
  isKnownType,
  relativeTime,
  severityOf,
  typesOf,
} from './notification-presentation';

@Component({
  selector: 'app-notifications',
  standalone: true,
  imports: [CommonModule, TranslateModule, MaterialModule, TablerIconsModule],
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
    // Before the first load the shell's connect() already triggers the refresh.
    if (this.store.initialized()) this.store.refresh();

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
  }

  loadMore(): void {
    if (this.isAll()) this.store.loadMore();
    else this.store.loadMoreCategory();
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
    const ok = await this.store.delete(item.id);
    if (!ok) this.toastr.error(this.translate.instant('d3.toast.errorOp'));
  }

  async markAllAsRead(): Promise<void> {
    const ok = await this.store.markAllAsRead();
    if (!ok) this.toastr.error(this.translate.instant('d3.toast.errorOp'));
  }

  retry(): void {
    this.store.refresh();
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
