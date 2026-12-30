import { Component, OnInit, inject, effect, untracked, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { skip } from 'rxjs';
import { RowLinkService } from 'src/app/services/row-link.service';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { AccountTab, AccountsPageTab } from './components/account-tabs-bar/account-tabs-bar.component';
import { ProfileChangesComponent } from '../profile-changes/profile-changes.component';
import { AccountProfileChangesService } from '../../services/account-profile-changes.service';
import { PAGE_FLAGS } from 'src/app/config/page-flags';
import { AccountCardComponent } from './components/account-card/account-card.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AccountService } from '../../services/account.service';
import {
  Account, AccountEnvironmentFilter, AccountSanctionFilter, DEFAULT_ACCOUNT_ENVIRONMENT, parseAccountEnvironment,
} from '../../interfaces/account.model';
import { SanctionBadgesComponent } from 'src/app/components/dashboard3/sanctions/sanction-badges/sanction-badges.component';
import { SanctionSelectComponent } from 'src/app/components/dashboard3/sanctions/sanction-select/sanction-select.component';
import { StatItem } from '../../interfaces/stats.model';
import { getVisiblePages } from 'src/app/utils/pagination.util';

export type { Account } from '../../interfaces/account.model';

/** The account-status tabs a URL may name (profile changes is handled apart). */
const ACCOUNT_URL_TABS: AccountTab[] = ['all', 'active', 'under_review', 'rejected', 'disabled'];
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CountUpDirective } from '../../directives/count-up.directive';
import { LoginService } from '../../services/login/login.service';
import {
  accountIdLabel, accountIdValue, accountInitials, accountPropertiesValue, accountReviewLink,
  accountStatusLabel, accountTone, accountTypeLabel, accountWalletLink,
} from './account-display.util';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

@Component({
  selector: 'app-account-management',
  standalone: true,
  imports: [
    CommonModule,
    MaterialModule,
    TablerIconsModule,
    AccountCardComponent,
    DashboardLoadingComponent,
    DashboardEmptyComponent,
    TranslateModule,
    ProfileChangesComponent,
    AppPluralPipe,
    CountUpDirective,
    SanctionBadgesComponent,
    SanctionSelectComponent, RovingFocusDirective
  ],
  templateUrl: './account-management.component.html',
  styleUrl: './account-management.component.scss'
})
export class AccountManagementComponent implements OnInit {
  private accountService = inject(AccountService);
  private cdr = inject(ChangeDetectorRef);
  private translate = inject(TranslateService);
  private profileChangesService = inject(AccountProfileChangesService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private rowLinks = inject(RowLinkService);
  private login = inject(LoginService);

  // The profile-changes tab lives in the URL (?tab=profile-changes) so the review
  // screen's back button and breadcrumb return to it.
  activeTab: AccountsPageTab = PAGE_FLAGS['profile-changes'] && this.route.snapshot.queryParamMap.get('tab') === 'profile-changes'
    ? 'profile_changes'
    : this.accountService.activeTab();
  profileChangesCount: number | null = null;
  // The service keeps the search across navigation (like the tab and page) — start from it
  // so the box matches the list after coming back (BUG-2655).
  searchQuery = this.accountService.searchQuery();
  /** The API rejects a longer search with a 400 (BUG-3634). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;

  accounts: Account[] = [];
  totalPages  = 1;
  currentPage = 1;
  totalCount  = 0;
  pageNumbers: number[] = [];
  isLoading   = false;
  /** The accounts request failed — the grid shows error + retry instead of "no accounts". */
  loadError   = false;
  /** The failed load was a 403 (BUG-2496). */
  loadForbidden = false;
  newestFirst = true;

  stats: StatItem[] = [
    { label: 'd3.accountManagement.stats.total',       value: '—', icon: 'database',    color: 'primary', valueColor: 'var(--d3-ink-950)'    },
    { label: 'd3.accountManagement.stats.active',      value: '—', icon: 'circle-check', color: 'success', valueColor: 'var(--d3-green-600)' },
    { label: 'd3.accountManagement.stats.underReview', value: '—', icon: 'clock',        color: 'warning', valueColor: 'var(--d3-amber-600)' },
    { label: 'd3.accountManagement.stats.rejected',    value: '—', icon: 'circle-x',     color: 'danger',  valueColor: 'var(--d3-red-500)' },
  ];

  constructor() {
    effect(() => {
      this.accounts    = this.accountService.accounts();
      this.currentPage = this.accountService.currentPage();
      this.isLoading   = this.accountService.isLoading();
      // resource() drops its value while a new page loads; keep the last totals so the
      // pager stays mounted and the focused page button keeps focus (BUG-3046).
      if (!this.isLoading) {
        this.totalPages = this.accountService.totalPages();
        this.totalCount = this.accountService.totalCount();
      }
      this.loadError   = this.accountService.loadFailed();
      this.loadForbidden = this.accountService.loadForbidden();
      this.newestFirst = this.accountService.newestFirst();
      // The service may reset an invalid filter on its own (ACCOUNT_FILTER_SANCTION_INVALID).
      this.sanctionFilter = this.accountService.sanctionFilter();
      this.environmentFilter = this.accountService.environmentFilter();
      this.pageNumbers = Array.from({ length: this.totalPages }, (_, i) => i + 1);

      const s = this.accountService.accountStats();
      this.summary = !this.loadError && s ? {
        total: s.total,
        active: s.activeOrPublished,
        underReview: s.underReview,
        rejected: s.rejected,
        others: Math.max(0, s.total - s.activeOrPublished - s.underReview - s.rejected),
      } : null;
      if (this.loadError) {
        // "—" rather than stale or zero figures when the request failed.
        this.stats.forEach(stat => stat.value = '—');
      } else if (s) {
        this.stats[0].value = String(s.total);
        this.stats[1].value = String(s.activeOrPublished);
        this.stats[2].value = String(s.underReview);
        this.stats[3].value = String(s.rejected);
      }

      this.cdr.markForCheck();
    });

    // BUG-3952: the status tab and page are written to the URL whenever they change (TAS-4139: and the environment).
    effect(() => {
      this.accountService.activeTab();
      this.accountService.currentPage();
      this.accountService.environmentFilter();
      untracked(() => this.syncUrl());
    });

    // A page past the end (e.g. an old link): go to the last one.
    effect(() => {
      if (this.accountService.isLoading() || this.accountService.loadFailed()) return;
      const last = this.accountService.totalPages();
      if (this.accountService.totalCount() > 0 && this.accountService.currentPage() > last) {
        this.accountService.goToPage(last);
      }
    });

    // Later query changes on this same page (the side menu, an in-app link).
    this.route.queryParamMap
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(q => { if (!this.applyUrl(q)) this.syncUrl(); });
  }

  /**
   * BUG-3952: ?tab= (all | active | under_review | rejected | disabled | profile-changes) and
   * ?page= open on that tab and page. Without either, the tab and page the service kept
   * (coming back from an account's review) stay — and are written to the URL.
   * TAS-4139: ?env= (demo | all) opens on that environment; without it the kept one stays
   * (production at first). An unknown value falls back to production.
   * Returns whether the service state changed.
   */
  private applyUrl(q: ParamMap): boolean {
    const t = q.get('tab');
    if (PAGE_FLAGS['profile-changes'] && t === 'profile-changes') {
      this.activeTab = 'profile_changes';
      return false;
    }
    let changed = false;
    // Before the tab and page: changing the environment goes back to page 1.
    if (q.has('env')) {
      const env = parseAccountEnvironment(q.get('env'));
      if (env !== this.accountService.environmentFilter()) {
        this.accountService.setEnvironmentFilter(env);
        changed = true;
      }
    }
    if (!q.has('tab') && !q.has('page')) return changed;
    const tab = ACCOUNT_URL_TABS.find(x => x === t) ?? 'all';
    const n = Number(q.get('page'));
    const page = Number.isInteger(n) && n >= 1 ? n : 1;
    this.activeTab = tab;
    if (tab !== this.accountService.activeTab()) {
      this.accountService.setTab(tab);
      changed = true;
    }
    if (page !== this.accountService.currentPage()) {
      this.accountService.goToPage(page);
      changed = true;
    }
    return changed;
  }

  /** Writes the open tab (and the list's page) to the URL — defaults stay out of it. */
  private syncUrl(): void {
    const serviceTab = this.accountService.activeTab();
    const page = this.accountService.currentPage();
    const wantTab = this.isProfileChangesTab ? 'profile-changes' : serviceTab === 'all' ? null : serviceTab;
    const wantPage = !this.isProfileChangesTab && page > 1 ? String(page) : null;
    const env = this.accountService.environmentFilter();
    const wantEnv = !this.isProfileChangesTab && env !== DEFAULT_ACCOUNT_ENVIRONMENT ? env : null;
    const q = this.route.snapshot.queryParamMap;
    if (q.get('tab') === wantTab && q.get('page') === wantPage && q.get('env') === wantEnv) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: wantTab, page: wantPage, env: wantEnv },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  retryLoad(): void {
    this.accountService.retry();
  }

  ngOnInit(): void {
    this.applyUrl(this.route.snapshot.queryParamMap);
    if (!PAGE_FLAGS['profile-changes']) return;
    this.profileChangesService.list({ pageNumber: 1, pageSize: 1 }).subscribe({
      next: (res) => this.profileChangesCount = res?.totalCount ?? null,
      error: () => this.profileChangesCount = null
    });
  }

  get isProfileChangesTab(): boolean {
    return this.activeTab === 'profile_changes';
  }

  // The status filter in the header only knows account statuses.
  get accountTab(): AccountTab {
    return this.isProfileChangesTab ? this.accountService.activeTab() : this.activeTab as AccountTab;
  }

  // Every tab is filtered by the API; filtering a page here again would drop cards
  // while the count and page numbers still describe the unfiltered list.
  get filteredAccounts(): Account[] {
    return this.accounts;
  }

  get emptyTitleKey(): string {
    return `d3.emptyState.accounts.${this.activeTab}.title`;
  }

  get emptyDescKey(): string {
    return `d3.emptyState.accounts.${this.activeTab}.desc`;
  }

  setActiveTab(tab: AccountsPageTab): void {
    this.activeTab = tab;
    if (tab !== 'profile_changes') this.accountService.setTab(tab);
    // Also when the service's tab didn't change (back from profile changes to the same tab).
    this.syncUrl();
  }

  onSearchChange(query: string): void {
    query = clampSearch(query);
    this.searchQuery = query;
    this.accountService.setSearch(query);
  }

  // ── TAS-2552: platform action filter ──────────────────────────────────

  sanctionFilter: AccountSanctionFilter = this.accountService.sanctionFilter();

  readonly sanctionFilters: { value: AccountSanctionFilter; label: string }[] = [
    { value: '',           label: 'd3.sanctions.filter.all' },
    { value: 'active',     label: 'd3.sanctions.filter.active' },
    { value: 'suspension', label: 'd3.sanctions.filter.suspension' },
    { value: 'ban',        label: 'd3.sanctions.filter.ban' },
    { value: 'none',       label: 'd3.sanctions.filter.none' },
  ];

  onSanctionFilterChange(value: AccountSanctionFilter): void {
    this.sanctionFilter = value;
    this.accountService.setSanctionFilter(value);
  }

  // ── TAS-4139: production / demo / all ──────────────────────────────────

  environmentFilter: AccountEnvironmentFilter = this.accountService.environmentFilter();

  readonly environmentFilters: { value: AccountEnvironmentFilter; label: string }[] = [
    { value: 'production', label: 'd3.accountManagement.environment.production' },
    { value: 'demo',       label: 'd3.accountManagement.environment.demo' },
    { value: 'all',        label: 'd3.accountManagement.environment.all' },
  ];

  /** Dark border only off the default (production), like the other filters when set. */
  get environmentChanged(): boolean {
    return this.environmentFilter !== DEFAULT_ACCOUNT_ENVIRONMENT;
  }

  onEnvironmentChange(value: string): void {
    const env = parseAccountEnvironment(value);
    this.environmentFilter = env;
    this.accountService.setEnvironmentFilter(env);
  }

  // The environment is the scope of the page, not a search filter: "clear" leaves it as is.
  clearFilters(): void {
    this.onSearchChange('');
    if (this.sanctionFilter) this.onSanctionFilterChange('');
  }

  onSortChange(value: boolean): void {
    this.accountService.setNewestFirst(value);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.accountService.goToPage(page);
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  // ── Redesign ─────────────────────────────────────────────────────────────

  /** Summary numbers from the stats endpoint; null while loading or after a failed load. */
  summary: { total: number; active: number; underReview: number; rejected: number; others: number } | null = null;

  /** Cards first (default) or a dense table. */
  viewMode: 'cards' | 'table' = 'cards';

  /** Status tabs; each shows its count when the stats know it. */
  readonly pageTabs: { key: AccountsPageTab; label: string }[] = [
    { key: 'all',          label: 'd3.accountManagement.tabs.all' },
    { key: 'active',       label: 'd3.accountManagement.tabs.active' },
    { key: 'under_review', label: 'd3.accountManagement.tabs.underReview' },
    { key: 'rejected',     label: 'd3.accountManagement.tabs.rejected' },
    // BUG-3920: approved accounts the admins disabled — no longer under "Active".
    { key: 'disabled',     label: 'd3.accountManagement.tabs.disabled' },
    ...(PAGE_FLAGS['profile-changes']
      ? [{ key: 'profile_changes' as const, label: 'd3.accountManagement.tabs.profileChanges' }]
      : []),
  ];

  tabCount(key: AccountsPageTab): number | null {
    if (key === 'profile_changes') return this.profileChangesCount;
    if (!this.summary) return null;
    // The stats carry no disabled count (BUG-3920): that tab shows none rather than a wrong one.
    if (key === 'disabled') return null;
    return { all: this.summary.total, active: this.summary.active, under_review: this.summary.underReview, rejected: this.summary.rejected }[key];
  }

  /** Status bar: every status in the legend (even at 0), only non-empty ones in the bar. */
  get summaryParts(): { key: string; label: string; count: number; color: string }[] {
    const s = this.summary;
    if (!s) return [];
    return [
      { key: 'active',      label: 'd3.accountManagement.tabs.active',      count: s.active,      color: 'var(--d3-green-600)' },
      { key: 'underReview', label: 'd3.accountManagement.tabs.underReview', count: s.underReview, color: 'var(--d3-amber-600)' },
      { key: 'rejected',    label: 'd3.accountManagement.tabs.rejected',    count: s.rejected,    color: 'var(--d3-red-500)' },
      { key: 'others',      label: 'd3.accountManagement.statsOthers',      count: s.others,      color: 'var(--d3-ink-400)' },
    ];
  }

  share(count: number): number {
    return this.summary?.total ? Math.round((count / this.summary.total) * 100) : 0;
  }

  toggleSort(): void {
    this.onSortChange(!this.newestFirst);
  }

  get canViewWallet(): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === 'wallet.view');
  }

  private reviewTree(account: Account) {
    return this.router.createUrlTree(accountReviewLink(account, this.router.url));
  }

  /** The row's real address, for its link (BUG-4026). */
  reviewHref(account: Account): string {
    return this.rowLinks.href(this.reviewTree(account));
  }

  goToReview(account: Account, event?: Event): void {
    event?.stopPropagation();
    this.rowLinks.open(this.reviewTree(account), event);
  }

  goToWallet(account: Account, event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(accountWalletLink(account, this.router.url));
  }

  statusLabel(a: Account): string { return accountStatusLabel(a, this.translate); }
  tone(a: Account): string { return accountTone(a); }
  idLabel(a: Account): string { return accountIdLabel(a, this.translate); }
  idValue(a: Account): string { return accountIdValue(a); }
  typeLabel(a: Account): string { return accountTypeLabel(a, this.translate); }
  propertiesValue(a: Account): string { return accountPropertiesValue(a, this.translate); }
  initials(a: Account): string { return accountInitials(a); }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }
}
