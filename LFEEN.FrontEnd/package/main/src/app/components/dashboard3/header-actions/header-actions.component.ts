import { ChangeDetectorRef, Component, DestroyRef, Injector, afterNextRender, computed, inject, signal, viewChild, viewChildren } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FocusOrigin } from '@angular/cdk/a11y';
import { MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { isFocusLost } from 'src/app/utils/dialog-trigger-focus.util';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { MaterialModule } from 'src/app/material.module';
import { CoreService } from 'src/app/services/core.service';
import { TranslateLanguageService } from 'src/app/services/translate-language.service';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { AdminNotificationsStore } from 'src/app/pages/dashboards/dashboard3/services/admin-notifications-store.service';
import { NotificationNavigator } from 'src/app/pages/dashboards/dashboard3/services/notification-navigator.service';
import { AdminNotification } from 'src/app/pages/dashboards/dashboard3/interfaces/admin-notification.model';
import { platformOfUrl } from 'src/app/pages/dashboards/dashboard3/services/platform.service';
import {
  iconOf,
  isKnownType,
  relativeTime,
  severityOf,
} from 'src/app/pages/dashboards/dashboard3/pages-d3/notifications/notification-presentation';
import { userInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { D3IconComponent } from '../d3-icon/d3-icon.component';
import { ThemeToggleComponent } from '../theme-toggle/theme-toggle.component';

interface AppLanguage {
  language: string;
  code: string;
  icon: string;
}

/** How many of the latest notifications the dropdown lists. */
const DROPDOWN_LIMIT = 6;

/**
 * The account cluster at the end of every page header: notifications (badge + dropdown),
 * light / dark mode, language, and the account menu (profile, sign out). One component, so the executive
 * dashboard header and every other page's header behave identically — the sidebar no
 * longer repeats any of it.
 */
@Component({
  selector: 'app-d3-header-actions',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, D3IconComponent, ThemeToggleComponent],
  templateUrl: './header-actions.component.html',
  styleUrl: './header-actions.component.scss',
})
export class HeaderActionsComponent {
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);
  private readonly settings = inject(CoreService);
  private readonly translateLanguage = inject(TranslateLanguageService);
  private readonly toastr = inject(ToastrService);
  private readonly navigator = inject(NotificationNavigator);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);
  readonly loginService = inject(LoginService);
  readonly notificationsStore = inject(AdminNotificationsStore);

  readonly languages: AppLanguage[] = [
    { language: 'العربية', code: 'ar', icon: '/assets/images/flag/icon-flag-es.svg' },
    { language: 'English', code: 'en', icon: '/assets/images/flag/icon-flag-en.svg' },
  ];

  readonly user = this.loginService.currentUser;
  readonly initials = computed(() => userInitials(this.user()?.fullName));
  readonly displayName = computed(() => this.user()?.fullName || this.user()?.email || '');
  readonly displayRole = computed(() => {
    const roles = this.user()?.roles;
    return Array.isArray(roles) ? roles.join(', ') : (roles || '');
  });

  private readonly lang = computed(() => this.settings.getOptionsSignal()().language);
  readonly isRtl = computed(() => this.lang() !== 'en');

  /** Relative times ("5 minutes ago") re-read once a minute while the page is open. */
  private readonly now = signal(Date.now());
  readonly latest = computed(() => this.notificationsStore.items().slice(0, DROPDOWN_LIMIT));
  readonly openingId = this.navigator.openingId;

  /** Where focus lands once "mark all as read" removes its own button (BUG-4019). */
  private readonly notifItems = viewChildren('notifItem', { read: MatMenuItem });
  private readonly notifFooter = viewChild('notifFooter', { read: MatMenuItem });
  /** BUG-4222: "mark all as read" is a menu item, so the arrow keys reach it. */
  private readonly notifMarkAll = viewChild('notifMarkAll', { read: MatMenuItem });
  private readonly notifTrigger = viewChild('notifTrigger', { read: MatMenuTrigger });

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  // Read live: a language switch only changes the :lang param, so this component is reused.
  get selectedLanguage(): AppLanguage {
    const code = this.lang();
    return this.languages.find(l => l.code === code) || this.languages[0];
  }

  unreadBadge(): string {
    const n = this.notificationsStore.unreadCount();
    // Rendered inside dir="ltr" so "99+" reads the same in RTL and LTR.
    return n > 99 ? '99+' : String(n);
  }

  // ── Notifications dropdown ──
  onNotificationsOpened(): void {
    // A failed list load stays on screen as an error state — opening the menu retries it.
    const store = this.notificationsStore;
    if (store.listError() && !store.loading()) store.refresh();
    // BUG-4222: "mark all as read" is now the menu's first item. Opening still lands on the first
    // notification (as before), so Enter right after opening never marks everything read by accident;
    // ArrowUp / Home reach "mark all".
    const origin = this.notifTrigger()?._openedBy ?? 'program';
    afterNextRender(() => this.keepOpeningFocusOnFirstNotification(origin), { injector: this.injector });
  }

  /**
   * MatMenu focuses its first item in an afterNextRender of its own. Whichever runs first: if focus
   * is still outside the menu, or on "mark all" (the menu's pick), move it to the first notification.
   * Focus already on another item of the menu is left alone.
   */
  private keepOpeningFocusOnFirstNotification(origin: FocusOrigin): void {
    const first = this.notifItems()[0];
    const markAll = this.notifMarkAll();
    if (!first || !markAll) return;
    const host = markAll._getHostElement();
    const panel = host.closest('[role="menu"]');
    const active = document.activeElement;
    if (!panel || (active !== host && panel.contains(active))) return;
    first.focus(origin);
  }

  openNotification(item: AdminNotification): void {
    if (!this.navigator.open(item)) {
      // No screen for this type — the inbox page still shows it in full.
      this.navigateTo('notifications');
    }
  }

  async markAllAsRead(event: Event): Promise<void> {
    // Keep the menu open so the admin sees the items flip to read.
    event.stopPropagation();
    // A second press while one request is running changes nothing here, focus included.
    const ownsRequest = !this.notificationsStore.markingAll();
    const button = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    // A keyboard press (Enter / Space) fires a click with detail 0.
    const origin: FocusOrigin = event instanceof MouseEvent && event.detail > 0 ? 'mouse' : 'keyboard';
    const ok = await this.notificationsStore.markAllAsRead();
    if (!ok) this.toastr.error(this.translate.instant('d3.toast.errorOp'));
    if (ownsRequest) this.restoreFocusAfterMarkAll(button, origin);
  }

  /**
   * BUG-4019: the button is disabled while the request runs and removed once nothing is unread, so
   * focus falls to <body> with the menu still open. On failure it goes back to the button; on success
   * to the first notification (or "view all" when the list is empty). MatMenuItem.focus also updates
   * the menu's key manager, so the arrow keys continue from there. Focus the user moved elsewhere,
   * or a menu closed in the meantime, is left alone.
   */
  private restoreFocusAfterMarkAll(button: HTMLElement | null, origin: FocusOrigin): void {
    this.cdr.detectChanges(); // apply the released lock / removed button before looking at focus
    if (!isFocusLost()) return;
    if (button?.isConnected && !button.hasAttribute('disabled')) {
      // Through MatMenuItem so the menu's key manager follows (BUG-4222); arrows continue from here.
      const markAll = this.notifMarkAll();
      if (markAll?._getHostElement() === button) markAll.focus(origin);
      else button.focus();
      return;
    }
    const target = this.notifItems()[0] ?? this.notifFooter();
    if (target?._getHostElement().isConnected) target.focus(origin);
  }

  retryNotifications(event: Event): void {
    event.stopPropagation();
    this.notificationsStore.refresh();
  }

  notificationIcon(type: string): string {
    return iconOf(type);
  }

  severityClass(type: string): string {
    return `sev-${severityOf(type)}`;
  }

  typeLabelKey(type: string): string {
    return isKnownType(type) ? `d3.notifications.types.${type}` : 'd3.notifications.types.default';
  }

  timeLabel(item: AdminNotification): string {
    return relativeTime(item.createdAt, this.lang(), this.now());
  }

  // ── Language / account ──
  /**
   * Opens the same page under the chosen language. The language is applied (and saved as the
   * preference) only once that navigation succeeds: a page can still refuse to be left (a guard
   * answering "stay"), and the screen, <html dir> and the saved preference must then stay as they
   * were (BUG-3696). languageSyncGuard already applies the URL's language while the navigation
   * activates, before the page's first request.
   */
  changeLanguage(lang: AppLanguage): void {
    const urlSegments = this.router.url.split('/').filter(Boolean);
    if (urlSegments.length > 0 && this.languages.some(l => l.code === urlSegments[0])) {
      urlSegments[0] = lang.code;
    } else {
      urlSegments.unshift(lang.code);
    }
    const target = '/' + urlSegments.join('/');

    // Already there (the current language picked again): the router would skip it, so just save it.
    if (target === this.router.url) {
      this.applyLanguage(lang.code);
      return;
    }
    this.router.navigateByUrl(target).then(
      (ok) => { if (ok) this.applyLanguage(lang.code); },
      () => {},
    );
  }

  private applyLanguage(code: string): void {
    this.settings.setOptions({ language: code, dir: code === 'ar' ? 'rtl' : 'ltr' }, true);
    // The guard has usually applied it already; the service skips a repeat (BUG-4154).
    this.translateLanguage.use(code);
  }

  private langPrefix(): string {
    const urlSegments = this.router.url.split('/').filter(Boolean);
    return urlSegments.length > 0 && this.languages.some(l => l.code === urlSegments[0])
      ? urlSegments[0]
      : (this.selectedLanguage.code || 'ar');
  }

  navigateTo(page: 'profile' | 'notifications'): void {
    this.router.navigateByUrl(`/${this.langPrefix()}/${this.pageBase(page)}/${page}`);
  }

  /**
   * BUG-5194: the open platform comes from the URL, so the inbox opens under the platform shown
   * (/d3/ride/notifications on Ride); /d3/notifications would switch the admin to Lfeen. The profile
   * page is shared and stays at /d3/profile.
   */
  private pageBase(page: 'profile' | 'notifications'): string {
    return page === 'notifications' && platformOfUrl(this.router.url) === 'ride' ? 'd3/ride' : 'd3';
  }

  logout(): void {
    const lang = this.langPrefix();
    this.loginService.logout();
    this.router.navigateByUrl(`/${lang}/d3/login`);
  }
}
