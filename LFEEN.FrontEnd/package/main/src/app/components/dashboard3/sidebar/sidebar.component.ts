import { Component, computed, DestroyRef, effect, ElementRef, EventEmitter, HostBinding, inject, Input, Output, signal } from '@angular/core';
import { MaterialModule } from 'src/app/material.module';
import { Router, RouterModule, NavigationEnd } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FOOTER_GROUP_KEY, NavItem, SidebarService } from '../../../pages/dashboards/dashboard3/services/sidebar.service';
import { LoginService } from '../../../pages/dashboards/dashboard3/services/login/login.service';
import { SidebarCountsService } from '../../../pages/dashboards/dashboard3/services/sidebar-counts.service';
import { CoreService } from 'src/app/services/core.service';
import { filter } from 'rxjs/operators';
import { isNewTabGesture, RowLinkService } from 'src/app/services/row-link.service';
import { PAGE_FLAGS } from 'src/app/config/page-flags';
import {
  SETTINGS_PERMISSIONS, hasSettingsPermission,
} from '../../../pages/dashboards/dashboard3/interfaces/platform-settings.model';
import { PlatformService } from '../../../pages/dashboards/dashboard3/services/platform.service';
import { PlatformSwitcherComponent } from '../platform-switcher/platform-switcher.component';
import {
  RIDE_APPROVALS_SIDEBAR_KEY, RideApprovalsBadgeService,
} from '../../../pages/dashboards/dashboard3/apps/ride/services/ride-approvals-badge.service';

/** A titled sidebar section (TAS-2711); `icon` is its first page's, used in the icon-only rail. */
export interface NavSection {
  key: string;
  title: string;
  icon: string;
  items: NavItem[];
}

/** The only count shown in the danger colour; every other count is neutral. */
// TAS-3659: open SOS reports (ride-safety) badge in red, like complaints, once the server counts them.
const DANGER_COUNT_KEYS = new Set(['complaints', 'ride-safety']);

@Component({
  selector: 'app-dashboard3-sidebar',
  standalone: true,
  imports: [MaterialModule, RouterModule, TablerIconsModule, CommonModule, TranslateModule, A11yModule, PlatformSwitcherComponent],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss'
})
export class SidebarComponent {
  @Input() collapsed = false;

  @Output() collapsedChange = new EventEmitter<boolean>();
  @Input() mobileMode = false;
  @Output() mobileClose = new EventEmitter<void>();
  /** Open as the mobile overlay drawer: focus is trapped inside and it's exposed as a modal dialog. */
  @Input() modal = false;

  @HostBinding('class.collapsed') get isCollapsed() {
    return this.collapsed && !this.mobileMode;
  }

  @HostBinding('class.mobile-mode') get isMobileMode() {
    return this.mobileMode;
  }

  closeMobile(): void {
    this.mobileClose.emit();
  }

  private rowLinks = inject(RowLinkService);
  /** TAS-3829: what waits on «طلبات الاعتماد» (its own source; see RideApprovalsBadgeService). */
  private rideApprovals = inject(RideApprovalsBadgeService);
  /** Lfeen / Lfeen Ride (behind the `ride` page flag): each platform has its own menu. */
  readonly platform = inject(PlatformService);

  expandedItems: { [key: string]: boolean } = {};
  /** Tracks router.url so the active-link lookup is computed once per navigation. */
  private currentUrl = signal(this.router.url);
  /** Settings link: same rule as its route guard, so it is never a dead link (BUG-2496). */
  private canViewSettings = computed(() =>
    !!PAGE_FLAGS['settings'] && hasSettingsPermission(this.loginService, SETTINGS_PERMISSIONS.view)
  );

  // Settings stays in the list on every page (the sidebar footer that duplicated it is gone);
  // it is only hidden from admins who can't open it.
  filteredNavItems = computed(() => {
    const canSettings = this.canViewSettings();
    // TAS-3677: the open platform's entries plus the shared (team and oversight) ones.
    const platform = this.platform.enabled ? this.platform.current() : null;
    const visible = this.sidebarService.sidebarItems().filter(item =>
      (canSettings || (item.translationKey !== 'd3.sidebar.settings' && item.key !== 'settings'))
      && (!platform || item.platform === 'shared' || (item.platform ?? 'lfeen') === platform)
    );
    return this.trimDividers(visible);
  });

  /**
   * The list split as the design draws it (TAS-2711): ungrouped entries on top with no
   * heading, the sections in payload order, and the system section pinned to the footer.
   * A payload without any `group` stays one untitled list, as before.
   */
  readonly sections = computed(() => {
    const items = this.filteredNavItems();
    if (!items.some(i => !!i.group)) {
      return { top: [] as NavItem[], groups: [{ key: 'all', title: '', icon: '', items }] as NavSection[], footer: [] as NavItem[] };
    }
    const top: NavItem[] = [];
    const footer: NavItem[] = [];
    const groups: NavSection[] = [];
    for (const item of items) {
      if (item.divider) continue;
      const group = item.group;
      if (!group) { top.push(item); continue; }
      if (group.key === FOOTER_GROUP_KEY) { footer.push(item); continue; }
      let section = groups.find(g => g.key === group.key);
      if (!section) {
        section = { key: group.key, title: group.title || group.key, icon: item.icon || 'point', items: [] };
        groups.push(section);
      }
      section.items.push(item);
    }
    return { top, groups, footer };
  });

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  constructor(
    private router: Router,
    private sidebarService: SidebarService,
    private translate: TranslateService,
    private loginService: LoginService,
    private settings: CoreService,
    private el: ElementRef,
    private countsService: SidebarCountsService,
  ) {
    // Counts load with the layout and refresh on their own (see SidebarCountsService);
    // a navigation re-reads them only when the last read is stale.
    this.countsService.start();
    inject(DestroyRef).onDestroy(() => this.countsService.stop());

    // TAS-3829: the approvals count is read only while its entry is in the shown menu
    // (RideDrivers.View and the Ride platform open).
    effect(() => {
      const shown = this.filteredNavItems().some(i => i.key === RIDE_APPROVALS_SIDEBAR_KEY);
      this.rideApprovals.setActive(shown);
    });
    inject(DestroyRef).onDestroy(() => this.rideApprovals.setActive(false));

    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      takeUntilDestroyed()
    ).subscribe(() => {
      this.currentUrl.set(this.router.url);
      this.countsService.refresh();
      this.rideApprovals.refresh();
    });

    // Open the group holding the current page (e.g. landing straight on a subscriptions page).
    effect(() => {
      const active = this.bestMatchingLink();
      if (!active) return;
      for (const item of this.filteredNavItems()) {
        if (item.children?.some(child => child.link === active)) {
          this.expandedItems[this.itemKey(item)] = true;
        }
      }
    });
  }

  /** Hiding items can leave a divider first, last, or next to another one — drop those. */
  private trimDividers(items: NavItem[]): NavItem[] {
    const result: NavItem[] = [];
    for (const item of items) {
      if (item.divider && (!result.length || result[result.length - 1].divider)) continue;
      result.push(item);
    }
    if (result[result.length - 1]?.divider) result.pop();
    return result;
  }

  private itemKey(item: NavItem): string {
    return item.id || item.translationKey || '';
  }

  /** Unique @for track key — static entries have no id/key, and dividers have nothing at all. */
  trackKey(item: NavItem, index: number): string {
    return item.divider ? `divider-${index}` : (item.id || item.link || item.translationKey || `item-${index}`);
  }

  getItemTitle(item: NavItem): string {
    return item.title || (item.translationKey ? this.translate.instant(item.translationKey) : '');
  }

  toggleSubmenu(item: NavItem, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    const key = this.itemKey(item);

    // A collapsed sidebar has no room for the submenu — expand it first and open the group.
    if (this.collapsed && !this.mobileMode) {
      this.collapsed = false;
      this.collapsedChange.emit(false);
      this.expandedItems[key] = true;
    } else {
      this.expandedItems[key] = !this.expandedItems[key];
    }

    if (this.expandedItems[key]) {
      setTimeout(() => {
        const expanded = this.el.nativeElement.querySelector('.d3-submenu-container.is-expanded');
        expanded?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 50);
    }
  }

  isExpanded(item: NavItem): boolean {
    return !!this.expandedItems[this.itemKey(item)];
  }

  getLangPrefix(): string {
    const lang = this.router.url.split('/')[1];
    return ['ar', 'en'].includes(lang) ? '/' + lang : '/' + this.currentLang;
  }

  buildLink(link?: string): string {
    if (!link) return '';
    const normalized = link.startsWith('/') ? link : '/' + link;
    return this.getLangPrefix() + normalized;
  }

  /**
   * The link's real address (e.g. "#/ar/d3/bookings"), so a middle click, Ctrl/⌘+click and
   * "Open link in new tab" open that page in the same language (BUG-4026). Recomputed per
   * navigation, since the language prefix comes from the URL.
   */
  private hrefs = computed(() => {
    this.currentUrl();
    const map = new Map<string, string>();
    const walk = (items: NavItem[]) => {
      for (const item of items) {
        if (item.link) map.set(item.link, this.rowLinks.href(this.buildLink(item.link)));
        if (item.children?.length) walk(item.children);
      }
    };
    walk(this.filteredNavItems());
    return map;
  });

  hrefFor(item: NavItem): string {
    return (item.link && this.hrefs().get(item.link)) || '#';
  }

  navigateTo(item: NavItem, event: Event): void {
    // A new-tab gesture on a real link is left to the browser, which opens its href.
    // The rail's flyout menu items are buttons, so they keep navigating in place.
    const onLink = (event.currentTarget as Element | null)?.tagName === 'A';
    if (item.link && onLink && isNewTabGesture(event)) return;
    event.preventDefault();
    if (!item.link) return;
    this.router.navigateByUrl(this.buildLink(item.link));
    if (this.mobileMode) this.mobileClose.emit();
  }

  // Some review flows live at a sibling path instead of nested under their list
  // page (e.g. unit-review/:buildingId/:unitId is not under /units/...), so the
  // link's own prefix can't detect them. Map those review paths to the list-page
  // link they conceptually belong to, so the sidebar still highlights correctly.
  private readonly activeUrlAliases: Record<string, string[]> = {
    '/d3/units':     ['/d3/unit-review'],
    '/d3/buildings': ['/d3/build-review'],
  };

  // When two sidebar items' links share a prefix (e.g. '/d3/roles' and
  // '/d3/roles/add'), naive prefix matching would mark both active at once.
  // Only the most specific matching link wins. Paths and query params are
  // compared separately, so '/d3/team-management?tab=logs' wins over
  // '/d3/team-management' only while that tab is the one open.
  private bestMatchingLink = computed<string | null>(() => {
    const [urlPath, urlQuery = ''] = this.currentUrl().split('?');
    const urlParams = new URLSearchParams(urlQuery);
    let best: string | null = null;
    let bestScore = -1;

    const consider = (itemLink: string, linkToMatch: string) => {
      const [linkPath, linkQuery = ''] = this.buildLink(linkToMatch).split('?');
      if (urlPath !== linkPath && !urlPath.startsWith(linkPath + '/')) return;
      const linkParams = [...new URLSearchParams(linkQuery)];
      if (!linkParams.every(([k, v]) => urlParams.get(k) === v)) return;
      const score = linkPath.length * 10 + linkParams.length;
      if (score > bestScore) {
        bestScore = score;
        best = itemLink;
      }
    };

    const walk = (items: NavItem[]) => {
      for (const item of items) {
        if (item.link) {
          consider(item.link, item.link);
          const aliases = this.activeUrlAliases[item.link] ?? [];
          aliases.forEach(alias => consider(item.link!, alias));
        }
        if (item.children?.length) walk(item.children);
      }
    };

    walk(this.filteredNavItems());
    return best;
  });

  isActive(item: NavItem): boolean {
    if (!item.link) return false;
    return item.link === this.bestMatchingLink();
  }




  isChildActive(item: NavItem): boolean {
    return !!item.children?.some(child => this.isActive(child));
  }

  /** Icon-only rail (collapsed on desktop; the mobile drawer is always full). */
  get isIconOnly(): boolean {
    return this.collapsed && !this.mobileMode;
  }

  /**
   * The sidebar sits on the inline-start side, so its collapse glyph follows the language.
   * Whole literals on purpose (BUG-4579): scripts/tabler-icons.mjs registers only the icon
   * names it finds as complete strings, so a name built from pieces renders an empty box.
   */
  get collapseIcon(): string {
    const rtl = this.settings.getOptionsSignal()().dir === 'rtl';
    if (rtl) return this.collapsed ? 'layout-sidebar-right-expand' : 'layout-sidebar-right-collapse';
    return this.collapsed ? 'layout-sidebar-left-expand' : 'layout-sidebar-left-collapse';
  }

  /** Label for the icon-only (collapsed) sidebar; empty disables the tooltip otherwise. */
  tooltipFor(label: string): string {
    return this.collapsed && !this.mobileMode ? label : '';
  }

  toggleSidebar(): void {
    this.collapsed = !this.collapsed;
    this.collapsedChange.emit(this.collapsed);
  }

  // ── Pending counts (TAS-2711) ──

  /** A page's own count; a page with sub-pages adds theirs (shown while it's closed). */
  itemCount(item: NavItem): number {
    const own = item.key === RIDE_APPROVALS_SIDEBAR_KEY ? this.rideApprovals.count() : this.countsService.count(item.key);
    return (item.children ?? []).reduce((sum, child) => sum + this.itemCount(child), own);
  }

  isDangerItem(item: NavItem): boolean {
    if (item.key && DANGER_COUNT_KEYS.has(item.key) && this.countsService.count(item.key) > 0) return true;
    return !!item.children?.some(child => this.isDangerItem(child));
  }

  groupCount(group: NavSection): number {
    return group.items.reduce((sum, item) => sum + this.itemCount(item), 0);
  }

  groupHasDanger(group: NavSection): boolean {
    return group.items.some(item => this.isDangerItem(item));
  }

  isGroupActive(group: NavSection): boolean {
    return group.items.some(item => this.isActive(item) || this.isChildActive(item));
  }

  /**
   * Accessible name of a page link in the icon-only rail (BUG-4579): its title is hidden
   * there, and the tooltip only describes. Carries the pending count too, since the label
   * replaces the link's own (screen-reader) count text. Null when expanded: the visible
   * title names the link.
   */
  itemAriaLabel(item: NavItem): string | null {
    if (!this.isIconOnly) return null;
    const title = this.getItemTitle(item);
    const count = this.itemCount(item);
    return count > 0
      ? `${title}${this.currentLang === 'en' ? ', ' : '، '}${this.translate.instant('d3.sidebar.pendingCount', { count })}`
      : title;
  }

  groupAriaLabel(group: NavSection): string {
    return this.groupCount(group) > 0
      ? `${group.title}${this.currentLang === 'en' ? ', ' : '، '}${this.translate.instant('d3.sidebar.groupHasPending')}`
      : group.title;
  }

  /** Rendered dir="ltr" so "99+" reads the same in both languages. */
  badgeText(count: number): string {
    return count > 99 ? '99+' : String(count);
  }
}
