import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { isForbiddenError } from '../../../utils/transport-error.util';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../../utils/search-text.util';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Subject, Subscription, debounceTime, distinctUntilChanged } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { MerchantSubscription, MerchantSubscriptionLine, SubscriberAccount, SubscriptionServiceItem } from '../interfaces/subscription.model';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { formatApiDateLocal, parseApiUtc } from 'src/app/utils/date-format.util';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { serviceVisual } from '../interfaces/service-visual.util';
import { resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { periodText } from '../interfaces/period-text.util';
import { accountFeesSummary, lineChargeKind } from '../interfaces/account-fees.util';
import { appLocale } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { TruncateTitleDirective } from 'src/app/components/dashboard3/truncate-title/truncate-title.directive';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';

interface SubscriptionStatCard {
  labelKey: string;
  subtitleKey: string;
  /** null = the overview didn't send this figure, so its card isn't shown. */
  value: number | null;
  icon: string;
  tone: 'purple' | 'blue' | 'green' | 'dark';
  currency: boolean;
}

const PAGE_SIZE = 10;
/** Service chips carry the name, so fewer fit than bare icons did. */
const MAX_SERVICE_ICONS = 2;

@Component({
  selector: 'app-subscription-management',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe, TruncateTitleDirective],
  templateUrl: './subscription-management.component.html',
  styleUrls: ['./subscription-management.component.scss', './subscription-management-layout.scss']
})
export class SubscriptionManagementComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private subscriptionsService = inject(SubscriptionsService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private core = inject(CoreService);

  readonly maxServiceIcons = MAX_SERVICE_ICONS;

  isLoading = true;
  listLoading = true;
  /** Overview (stat cards) failed — an inline error + retry replaces the cards. */
  statsError = false;
  /** The failed load was a 403 — the inline error says "no permission" (BUG-2496). */
  statsForbidden = false;
  /** Subscriber list failed — shown as error + retry, not "no subscribers". */
  listError = false;
  /** The failed load was a 403 — the inline error says "no permission" (BUG-2496). */
  listForbidden = false;
  searchQuery = '';
  /** The API rejects a longer search with a 400 (BUG-3872). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  expandedId: string | null = null;

  currentPage = 1;
  totalPages = 1;
  totalCount = 0;

  accounts: SubscriberAccount[] = [];
  misconfiguredServicesCount = 0;
  private pageRequest?: Subscription;
  /** Typed search, debounced into one server request (back to page 1). */
  private search$ = new Subject<string>();

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get currencyIconAlt(): string {
    return this.currentLang === 'en' ? 'SAR' : 'ريال سعودي';
  }

  get currencyIconEn(): boolean {
    return this.currentLang === 'en';
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  /** Rates can be fractions (0.5 SAR, 2.5%), which fmt() would round away. */
  fmtPrecise(value: number): string {
    return value.toLocaleString(appLocale(this.currentLang), { maximumFractionDigits: 4 });
  }

  /** Lines without a start or expiry (message balance, free) leave the date columns out. */
  hasDates(account: SubscriberAccount): boolean {
    return account.services.some(s => s.startDate !== '-' || s.endDate !== '-');
  }

  stats: SubscriptionStatCard[] = [
    { labelKey: '', subtitleKey: 'd3.subscriptions.stats.total', value: null, icon: 'users', tone: 'dark', currency: false },
    { labelKey: 'd3.subscriptions.stats.active', subtitleKey: 'd3.subscriptions.stats.activeDesc', value: null, icon: 'user-check', tone: 'green', currency: false },
    { labelKey: 'd3.subscriptions.stats.monthly', subtitleKey: 'd3.subscriptions.stats.monthlyDesc', value: null, icon: 'trending-up', tone: 'blue', currency: true },
    { labelKey: 'd3.subscriptions.stats.annual', subtitleKey: 'd3.subscriptions.stats.annualDesc', value: null, icon: 'calendar', tone: 'purple', currency: true },
    { labelKey: 'd3.subscriptions.stats.free', subtitleKey: 'd3.subscriptions.stats.freeDesc', value: null, icon: 'gift', tone: 'green', currency: false },
  ];

  get visibleStats(): SubscriptionStatCard[] {
    return this.stats.filter(s => s.value !== null);
  }

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.currentPage = 1;
        this.loadPage();
      });
    this.loadOverview();
    this.loadPage();

    // Category, plan, status and service names come back per Accept-Language, and the dates
    // are formatted once per load — refetch the same page on a language switch (BUG-4155),
    // keeping the facility open in the details. The overview is numbers only: no refetch.
    languageSwitches(this.translate, this.core.getLanguage())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadPage(true));
  }

  loadOverview(): void {
    this.isLoading = true;
    this.statsError = false;
    this.statsForbidden = false;
    this.subscriptionsService.getOverview().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (overview) => {
        // No distinct "total subscribers" figure (nor a growth %) exists in the API — the closest
        // available number is the count of merchants with an active subscription.
        // Units differ (BUG-4487): [0] counts facilities; [1] active and [4] free count services
        // (one facility can have several), so the labels name the unit and [1] says across how many.
        // Any figure the response leaves out stays null and its card is hidden — an undefined
        // value would otherwise throw in fmt() and stop the rest of the page from rendering.
        const num = (v: unknown) => (typeof v === 'number' ? v : null);
        this.stats[0].value = num(overview.totalMerchantsWithActiveSubscription);
        this.stats[1].value = num(overview.activeSubscriptionsCount);
        this.stats[2].value = num(overview.monthlyRevenue);
        this.stats[3].value = num(overview.annualRevenue);
        // No "automatic activation" card: every subscription activates on payment now.
        this.stats[4].value = num(overview.freeSubscriptionsCount);
        this.misconfiguredServicesCount = num(overview.misconfiguredServicesCount) ?? 0;
        this.isLoading = false;
      },
      error: (err) => {
        // Cards stay hidden (values are null); an inline error with retry takes their place.
        this.stats.forEach(s => s.value = null);
        this.statsError = true;
        this.statsForbidden = isForbiddenError(err);
        this.isLoading = false;
      }
    });
  }

  // Paginated by merchant row — a merchant's services array is never itself paginated.
  /** @param keepSelection keep the open facility when it's still on the page (language switch). */
  loadPage(keepSelection = false): void {
    const selectedId = keepSelection ? this.expandedId : null;
    this.pageRequest?.unsubscribe();
    this.listLoading = true;
    this.listError = false;
    this.listForbidden = false;
    this.pageRequest = this.subscriptionsService.getMerchantSubscriptions({
        search: this.searchQuery.trim() || undefined,
        pageNumber: this.currentPage,
        pageSize: PAGE_SIZE,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: page => {
          this.accounts = page.data.map(m => this.toAccount(m));
          this.totalCount = page.totalCount;
          this.totalPages = page.totalPages;
          this.expandedId = selectedId && this.accounts.some(a => a.id === selectedId) ? selectedId : null;
          this.listLoading = false;
        },
        error: err => {
          this.accounts = [];
          this.totalCount = 0;
          this.totalPages = 1;
          this.listLoading = false;
          this.listError = true;
          this.listForbidden = isForbiddenError(err);
          // 403 is the only case a retry can't fix — say why; otherwise the inline error is enough.
          if (err?.status === 403) this.toastr.error(resolveSubscriptionError(err, this.translate));
        },
      });
  }

  private toAccount(m: MerchantSubscription): SubscriberAccount {
    const services = (m.services ?? []).map(s => this.toServiceItem(s));
    // Lapsed lines stay in the details but aren't "active services" (BUG-2416).
    const activeServices = services.filter(s => !s.expired);
    return {
      id: m.accountId,
      facilityName: m.merchantName?.trim() || '-',
      category: m.merchantCategory?.trim() || '',
      // "Active" if any service is active, "Expired" once all of them have lapsed.
      status: (m.overallStatus ?? '').toLowerCase() === 'active' ? 'active' : 'expired',
      // Already localized by the API; the badge falls back to our own label without it.
      statusLabel: m.overallStatusLabel?.trim() || '',
      // Only currently-active lines, as a monthly figure. The annual total is just this ×12 —
      // there's no annual price any more — so it isn't shown.
      feesAmountValue: m.monthlyEquivalentTotal ?? 0,
      // Message packs aren't in that figure and unused per-operation lines add 0 to it (BUG-3815).
      feesSummary: accountFeesSummary(activeServices.map(s => s.chargeKind ?? 'package'), m.monthlyEquivalentTotal ?? 0),
      services,
      activeServices,
      activeCount: typeof m.activeServiceCount === 'number' ? m.activeServiceCount : activeServices.length,
    };
  }

  private toServiceItem(s: MerchantSubscriptionLine): SubscriptionServiceItem {
    // A Transaction line's charge is its usage rate; `price` is only meaningful otherwise.
    const rate = s.usageUnitType && s.usageUnitType !== 'None' && typeof s.usageUnitPrice === 'number' ? s.usageUnitPrice : null;
    const percent = rate !== null && s.usageUnitType === 'PercentageOfValue';
    const periodName = periodText(s.periodLabel, s.period);
    const item: SubscriptionServiceItem = {
      name: s.serviceName?.trim() || '-',
      categoryLabel: s.categoryLabel?.trim() || '-',
      icon: serviceVisual(s.serviceKey, s.categoryLabel).icon,
      priceKind: rate === null ? 'amount' : percent ? 'percent' : 'perUnit',
      priceValue: rate === null ? (typeof s.price === 'number' ? s.price : null) : percent ? rate * 100 : rate,
      periodName,
      periodLabel: [s.tierName?.trim(), periodName].filter(Boolean).join(' · ') || '-',
      startDate: formatApiDateLocal(s.startDate, this.currentLang) ?? '-',
      endDate: formatApiDateLocal(s.expiresAt, this.currentLang) ?? '-',
      // NotSubscribed | Active | Expired — anything not active is shown as lapsed.
      expired: (s.status ?? '').toLowerCase() !== 'active',
      billingModel: s.billingModel ?? 'Paid',
      statusLabel: s.statusLabel?.trim() || '',
      // A service subscribed per property (e.g. the tourism platform) appears once per property —
      // the name tells those lines apart (BUG-3925).
      propertyName: s.propertyName?.trim() || '',
      chargeKind: lineChargeKind(s),
    };
    // How much of the period has passed (display only), from the raw dates before they're formatted.
    const start = parseApiUtc(s.startDate ?? null)?.getTime() ?? NaN;
    const end = parseApiUtc(s.expiresAt ?? null)?.getTime() ?? NaN;
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      this.elapsed.set(item, Math.min(100, Math.max(0, ((Date.now() - start) / (end - start)) * 100)));
    }
    if (Number.isFinite(start)) this.startTs.set(item, start);
    if (Number.isFinite(end)) this.endTs.set(item, end);
    return item;
  }

  private readonly startTs = new WeakMap<SubscriptionServiceItem, number>();
  private readonly endTs = new WeakMap<SubscriptionServiceItem, number>();

  /** Whole days left on an active line with an end date; null otherwise. */
  daysLeftOf(svc: SubscriptionServiceItem): number | null {
    const end = this.endTs.get(svc);
    if (svc.expired || end === undefined) return null;
    return Math.max(0, Math.ceil((end - Date.now()) / 86_400_000));
  }

  /** The facility's earliest line start ("subscribed since"); null when no line has a start date. */
  sinceOf(account: SubscriberAccount): string | null {
    const starts = account.services.map(s => this.startTs.get(s)).filter((t): t is number => t !== undefined);
    if (!starts.length) return null;
    return new Date(Math.min(...starts)).toLocaleDateString(appLocale(this.currentLang), { day: 'numeric', month: 'long', year: 'numeric' });
  }

  private readonly router = inject(Router);

  /** The warning's shortcut to the services settings page. */
  goToSettings(): void {
    this.router.navigate([this.router.url.split('/')[1] || 'ar', 'd3', 'subscriptions', 'settings']);
  }

  /** Circumference of the period ring (r = 18). */
  readonly ringLength = 2 * Math.PI * 18;

  // ── Layout helpers (display only) ──

  private readonly elapsed = new WeakMap<SubscriptionServiceItem, number>();

  /** Share (0–100) of the line's period already used; null when it has no start/end. */
  elapsedOf(svc: SubscriptionServiceItem): number | null {
    return this.elapsed.get(svc) ?? null;
  }

  /** The facility shown in the detail panel: the one picked, else the first on the page. */
  get selectedAccount(): SubscriberAccount | null {
    return this.accounts.find(a => a.id === this.expandedId) ?? this.accounts[0] ?? null;
  }

  select(account: SubscriberAccount): void {
    this.expandedId = account.id;
  }

  initials(name: string): string {
    return nameInitials(name, { fallback: '-' });
  }

  statValue(i: number): number | null {
    return this.stats[i]?.value ?? null;
  }

  expiredCount(account: SubscriberAccount): number {
    return account.services.length - account.activeServices.length;
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  toggleExpand(account: SubscriberAccount): void {
    this.expandedId = this.expandedId === account.id ? null : account.id;
  }

  /** Searched on the server across all merchants, not just the page on screen (BUG-2405). */
  onSearchChange(value: string): void {
    value = clampSearch(value);
    this.searchQuery = value;
    this.search$.next(value.trim());
  }

  /** "Clear search" on the no-results state — empties the box via its [value] binding and reloads the full list. */
  clearSearch(): void {
    this.searchQuery = '';
    this.search$.next('');
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.loadPage();
  }

  extraServicesCount(account: SubscriberAccount): number {
    return Math.max(0, account.activeServices.length - MAX_SERVICE_ICONS);
  }

  /**
   * With one active line the row shows that line's own price — the same as the details —
   * instead of the monthly equivalent, which can differ (or be 0) and would contradict them.
   */
  singleActiveService(account: SubscriberAccount): SubscriptionServiceItem | null {
    return account.activeServices.length === 1 ? account.activeServices[0] : null;
  }

  activeServiceCount(account: SubscriberAccount): number {
    return account.activeServices.length;
  }
}
