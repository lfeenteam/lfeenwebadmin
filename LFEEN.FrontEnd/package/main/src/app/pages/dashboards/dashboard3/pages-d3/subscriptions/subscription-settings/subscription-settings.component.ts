import { Component, DestroyRef, ElementRef, HostListener, NgZone, OnInit, QueryList, ViewChildren, afterNextRender, inject } from '@angular/core';
import { CountUpDirective } from 'src/app/components/dashboard3/count-up/count-up.directive';
import { isForbiddenError } from '../../../utils/transport-error.util';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { Subscription, catchError, forkJoin, of } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';
import { normalizeSearchText } from 'src/app/pages/dashboards/dashboard3/utils/search-text.util';
import {
  OfferPriceKind,
  SubscriptionCatalogItem,
  SubscriptionOfferCard,
  SubscriptionPeriodOption,
  SubscriptionPricingItem,
} from '../interfaces/subscription.model';
import { serviceVisual } from '../interfaces/service-visual.util';
import { pricingStyleOf } from '../interfaces/pricing-style.util';
import { buildCatalogUpdate } from '../interfaces/catalog-update.util';
import { confirmServiceStateChange } from '../interfaces/service-state-confirm.util';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { LoginService } from '../../../services/login/login.service';
import { ToastrService } from 'ngx-toastr';
import { isCatalogConflict, resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { MatDialog } from '@angular/material/dialog';
import { ServiceFormDialogComponent, ServiceFormDialogData } from '../service-form-dialog/service-form-dialog.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

type StatusFilter = 'all' | 'enabled' | 'disabled' | 'soon';
type BillingType = 'Paid' | 'Free' | 'BuiltIn';

@Component({
  selector: 'app-subscription-settings',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe, CountUpDirective],
  templateUrl: './subscription-settings.component.html',
  styleUrls: ['./subscription-settings.component.scss', './subscription-settings-layout.scss']
})
export class SubscriptionSettingsComponent implements OnInit {
  private subscriptionsService = inject(SubscriptionsService);
  private login = inject(LoginService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private rowLinks = inject(RowLinkService);
  private core = inject(CoreService);
  /** The catalog load in flight — a newer one (language switch, retry) replaces it. */
  private catalogRequest?: Subscription;

  constructor(private translate: TranslateService, private router: Router) {}

  isLoading = true;
  /** The catalog failed to load — shown as error + retry, not "no services". */
  loadError = false;
  /** The failed load was a 403 — the inline error says "no permission" (BUG-2496). */
  loadForbidden = false;
  searchQuery = '';
  statusFilter: StatusFilter = 'all';

  offers: SubscriptionOfferCard[] = [];
  /** The PUT is in flight — the switch is disabled. */
  togglingId: string | null = null;
  /**
   * The stop dialog is loading or open. Kept apart from togglingId so the switch is NOT disabled
   * meanwhile: MatDialog can't hand focus back to a disabled element, so after Esc / Cancel it
   * would land on <body> (BUG-4345, same pattern as BUG-4366). A second click is stopped in code.
   */
  confirmingId: string | null = null;

  /** Keyed by offer.id (the catalog key) — the PUT needs the full original item. */
  private catalogByKey = new Map<string, SubscriptionCatalogItem>();

  statusFilterOptions: { value: StatusFilter; labelKey: string }[] = [
    { value: 'all', labelKey: 'd3.subscriptions.settings.filters.all' },
    { value: 'enabled', labelKey: 'd3.subscriptions.settings.status.enabled' },
    { value: 'disabled', labelKey: 'd3.subscriptions.settings.status.disabled' },
    { value: 'soon', labelKey: 'd3.subscriptions.settings.comingSoon' },
  ];

  get selectedFilterLabelKey(): string {
    return this.statusFilterOptions.find(o => o.value === this.statusFilter)?.labelKey ?? 'd3.subscriptions.settings.filters.all';
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.translate.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get currencyIconAlt(): string {
    return this.translate.currentLang === 'en' ? 'SAR' : 'ريال سعودي';
  }

  get currencyIconEn(): boolean {
    return this.translate.currentLang === 'en';
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.translate.currentLang);
  }

  offerName(offer: SubscriptionOfferCard): string {
    return this.translate.currentLang === 'en' ? offer.nameEn : offer.nameAr;
  }

  offerDesc(offer: SubscriptionOfferCard): string {
    return (this.translate.currentLang === 'en' ? offer.descEn : offer.descAr) || '';
  }

  featureText(feature: { textAr: string; textEn: string }): string {
    return this.translate.currentLang === 'en' ? feature.textEn : feature.textAr;
  }

  // GET /catalog carries the card's text, bullets and trial; the price comes from the service's
  // period options (Package) or its pricing row (Transaction / MessagePack). Either price list
  // failing only blanks the price box — the cards still load.
  ngOnInit(): void {
    this.loadCatalog();

    // categoryLabel comes back per Accept-Language — refetch on a language switch (BUG-4155).
    languageSwitches(this.translate, this.core.getLanguage())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadCatalog());
  }

  loadCatalog(): void {
    this.isLoading = true;
    this.loadError = false;
    this.loadForbidden = false;
    this.catalogRequest?.unsubscribe();
    this.catalogRequest = forkJoin({
      catalog: this.subscriptionsService.getCatalog(),
      pricing: this.subscriptionsService.getPricing().pipe(catchError(() => of([] as SubscriptionPricingItem[]))),
      options: this.subscriptionsService.getPeriodOptions().pipe(catchError(() => of([] as SubscriptionPeriodOption[]))),
    }).subscribe({
      next: ({ catalog, pricing, options }) => {
        this.activePricing = pricing.filter(p => p.isActive);
        this.activeOptions = options.filter(o => o.isActive);
        this.catalogByKey = new Map(catalog.map(item => [item.key, item]));
        this.offers = [...catalog]
          .sort((a, b) => a.displayOrder - b.displayOrder)
          .map(item => this.mapCatalogItemToOffer(item));
        this.isLoading = false;
      },
      error: err => {
        this.offers = [];
        this.isLoading = false;
        this.loadError = true;
        this.loadForbidden = isForbiddenError(err);
        // 403 is the only case a retry can't fix — say why; otherwise the inline error is enough.
        if (err?.status === 403) this.toastr.error(resolveSubscriptionError(err, this.translate));
      }
    });
  }

  private mapCatalogItemToOffer(item: SubscriptionCatalogItem): SubscriptionOfferCard {
    const meta = serviceVisual(item.key, item.categoryLabel);
    const pricing = this.activePricing.filter(p => p.subscriptionServiceId === item.id);
    const style = pricingStyleOf(item, pricing);
    const priceKind: OfferPriceKind =
      item.billingModel === 'Free' ? 'free'
      : item.billingModel === 'BuiltIn' ? 'builtIn'
      : style === 'MessagePack' ? 'messagePack'
      : style === 'Transaction' ? 'transaction'
      : 'package';

    // The default tier (no tier id) speaks for the card when a service has several.
    const pick = <T extends { subscriptionServiceTierId: number | null }>(rows: T[]) =>
      rows.find(r => r.subscriptionServiceTierId == null) ?? rows[0];
    const options = this.activeOptions.filter(o => o.subscriptionServiceId === item.id);
    const rate = pick(pricing.filter(p => p.period === 'None'));
    const pack = pick(pricing.filter(p => p.period === 'MessagePack'));
    const isPercent = rate?.usageUnitType === 'PercentageOfValue';
    const trialOn = item.billingModel === 'Paid' && item.hasTrial;

    return {
      id: item.key,
      icon: meta.icon,
      tone: meta.tone,
      active: item.isActive,
      available: item.isAvailable,
      nameAr: item.nameAr,
      nameEn: item.nameEn,
      descAr: item.descriptionAr ?? '',
      descEn: item.descriptionEn ?? '',
      features: (item.features ?? []).filter(f => f.isActive !== false),
      billingModel: item.billingModel ?? undefined,
      billingStyle: item.billingStyle ?? null,
      priceKind,
      fromPrice: options.length ? Math.min(...options.map(o => o.price)) : null,
      optionsCount: options.length,
      rateAmount: rate && !isPercent && typeof rate.usageUnitPrice === 'number' ? rate.usageUnitPrice : null,
      ratePercent: rate && isPercent && typeof rate.usageUnitPrice === 'number' ? rate.usageUnitPrice * 100 : null,
      rateCap: typeof rate?.usageMaxFeeAmount === 'number' ? rate.usageMaxFeeAmount : null,
      packPrice: typeof pack?.price === 'number' ? pack.price : null,
      messagesPerPack: typeof pack?.messagesPerPack === 'number' ? pack.messagesPerPack : null,
      trialDays: trialOn && item.billingStyle === 'Package' ? item.trialDurationDays ?? null : null,
      trialTransactions: trialOn && item.billingStyle === 'Transaction' ? item.trialTransactionCount ?? null : null,
    };
  }

  /** Active rows across every service — Transaction rates and MessagePack prices. */
  private activePricing: SubscriptionPricingItem[] = [];
  /** Active Package period options across every service. */
  private activeOptions: SubscriptionPeriodOption[] = [];

  /** Logo URLs that failed to load — the card falls back to the service icon. */
  readonly brokenLogos = new Set<string>();

  onLogoError(url: string): void {
    this.brokenLogos.add(url);
  }

  pricePerMessage(offer: SubscriptionOfferCard): number | null {
    const { packPrice: price, messagesPerPack: count } = offer;
    return price !== null && count ? price / count : null;
  }

  fmtPrecise(value: number): string {
    return value.toLocaleString(appLocale(this.translate.currentLang), { maximumFractionDigits: 4 });
  }

  get filteredOffers(): SubscriptionOfferCard[] {
    let list = this.offers;
    if (this.statusFilter === 'enabled') list = list.filter(o => o.active);
    if (this.statusFilter === 'disabled') list = list.filter(o => !o.active);
    if (this.statusFilter === 'soon') list = list.filter(o => o.active && !o.available);
    if (this.typeFilter) list = list.filter(o => (o.billingModel ?? 'Paid') === this.typeFilter);
    // Folded like the other admin lists: «الفوتره» finds «الفوترة», «zatca» finds «ZATCA» (BUG-4363).
    const q = normalizeSearchText(this.searchQuery);
    if (q) {
      list = list.filter(o => normalizeSearchText(o.nameAr).includes(q) || normalizeSearchText(o.nameEn).includes(q));
    }
    return list;
  }

  onSearchChange(value: string): void {
    this.searchQuery = value;
  }

  onFilterChange(value: StatusFilter): void {
    this.statusFilter = value;
    this.thumbReady = true;
    setTimeout(() => this.moveThumb());
  }

  // ── Layout helpers (display only) ──

  typeFilter: BillingType | null = null;
  readonly typeOrder: BillingType[] = ['Paid', 'Free', 'BuiltIn'];
  readonly fmtInt = (n: number) => this.fmt(Math.round(n));

  statusCount(value: StatusFilter): number {
    const o = this.offers;
    return value === 'all' ? o.length
      : value === 'enabled' ? o.filter(x => x.active).length
      : value === 'disabled' ? o.filter(x => !x.active).length
      : o.filter(x => x.active && !x.available).length;
  }

  typeCount(type: BillingType): number {
    return this.offers.filter(o => (o.billingModel ?? 'Paid') === type).length;
  }

  typeShare(type: BillingType): number {
    return this.offers.length ? (this.typeCount(type) / this.offers.length) * 100 : 0;
  }

  pickType(type: BillingType): void {
    this.typeFilter = this.typeFilter === type ? null : type;
  }

  get availableCount(): number {
    return this.offers.filter(o => o.active && o.available).length;
  }

  /** A paid service merchants can't buy yet: no period option / rate / pack price on file. */
  isUnpriced(o: SubscriptionOfferCard): boolean {
    if (o.priceKind === 'package') return !o.optionsCount;
    if (o.priceKind === 'transaction') return o.rateAmount === null && o.ratePercent === null;
    if (o.priceKind === 'messagePack') return o.packPrice === null;
    return false;
  }

  get unpricedOffers(): SubscriptionOfferCard[] {
    return this.offers.filter(o => o.active && this.isUnpriced(o));
  }

  get unpricedNames(): string {
    return this.unpricedOffers.map(o => this.offerName(o)).join(this.currencyIconEn ? ', ' : '، ');
  }

  categoryOf(offer: SubscriptionOfferCard): string {
    return this.catalogByKey.get(offer.id)?.categoryLabel || '';
  }

  // Sliding status thumb (same pattern as the other redesigned pages)
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  @ViewChildren('tabBtn') private tabBtns?: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;
  private tabsObserver?: ResizeObserver;

  private readonly thumbInit = afterNextRender(() => {
    this.tabBtns?.changes.subscribe(() => { this.observeTabs(); this.moveThumb(); });
    this.observeTabs();
    this.moveThumb();
    this.destroyRef.onDestroy(() => this.tabsObserver?.disconnect());
  });

  private observeTabs(): void {
    this.tabsObserver?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    this.tabsObserver = new ResizeObserver(() => this.zone.run(() => this.moveThumb()));
    this.tabBtns?.forEach(b => this.tabsObserver!.observe(b.nativeElement));

    // The bar too: a tab can move (another one grew) without its own size changing.

    const bar = this.tabBtns?.first?.nativeElement.parentElement;

    if (bar) this.tabsObserver.observe(bar);
  }

  @HostListener('window:resize')
  moveThumb(): void {
    const btn = this.tabBtns?.find(b => b.nativeElement.dataset['tab'] === this.statusFilter)?.nativeElement;
    if (!btn) return;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
  }

  // POST /catalog — the new service gets its key once here; prices, features and the rest are
  // set afterwards from its own settings page, which is where this opens on success.
  openCreateService(): void {
    if (!this.canManageCatalog) return;
    this.dialog.open(ServiceFormDialogComponent, {
      width: '1000px',
      maxWidth: '95vw',
      ariaLabelledBy: 'service-form-title',
      data: { mode: 'create' } as ServiceFormDialogData,
    }).afterClosed().subscribe(created => {
      if (!created) return;
      this.toastr.success(this.translate.instant('d3.serviceForm.created'));
      this.catalogByKey.set(created.key, created);
      this.offers = [...this.offers, this.mapCatalogItemToOffer(created)];
      this.router.navigate([this.router.url.split('/')[1] || 'ar', 'd3', 'subscriptions', 'settings', created.key]);
    });
  }

  get canManageCatalog(): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === 'subscriptions.managecatalog');
  }

  logoUrl(offer: SubscriptionOfferCard): string | null {
    const url = this.catalogByKey.get(offer.id)?.logoUrl ?? null;
    return url && !this.brokenLogos.has(url) ? url : null;
  }

  toggleActive(offer: SubscriptionOfferCard): void {
    const item = this.catalogByKey.get(offer.id);
    if (!item || !this.canManageCatalog || this.togglingId || this.confirmingId) return;

    // Turning it back on isn't confirmed — only switching off a service every merchant sees (BUG-4345).
    if (!item.isActive) {
      this.sendToggle(offer, item);
      return;
    }

    // Held while the subscriber count loads and the dialog is open, so a second click does nothing.
    this.confirmingId = offer.id;
    confirmServiceStateChange(
      { dialog: this.dialog, subscriptions: this.subscriptionsService, translate: this.translate },
      item,
      'stopped',
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(confirmed => {
      this.confirmingId = null;
      // The catalog may have reloaded meanwhile (language switch) — act on the current copy only.
      const current = this.catalogByKey.get(offer.id);
      if (!confirmed || !current?.isActive) return;
      this.sendToggle(this.offers.find(o => o.id === offer.id) ?? offer, current);
    });
  }

  private sendToggle(offer: SubscriptionOfferCard, item: SubscriptionCatalogItem): void {
    this.togglingId = offer.id;

    this.subscriptionsService.updateCatalogItem(item.id, buildCatalogUpdate(item, { isActive: !item.isActive })).subscribe({
      next: updated => {
        this.togglingId = null;
        // The answer's rowVersion replaces the loaded one, so the next toggle isn't refused as stale (BUG-3697).
        this.catalogByKey.set(updated.key ?? item.key, { ...item, ...updated, rowVersion: updated.rowVersion ?? null });
        offer.active = updated.isActive;
      },
      error: err => {
        this.togglingId = null;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
        // 409: someone else saved this service since the page loaded (stale rowVersion), or it's gone (404).
        // Nothing was written — reload so the card and its rowVersion are current before another try (BUG-3697).
        if (isCatalogConflict(err) || err?.status === 404) this.loadCatalog();
      },
    });
  }

  private serviceSettingsTree(offer: SubscriptionOfferCard) {
    const lang = this.router.url.split('/')[1] || 'ar';
    return this.router.createUrlTree([lang, 'd3', 'subscriptions', 'settings', offer.id]);
  }

  /** The card's real address, for its link (BUG-4026). */
  serviceSettingsHref(offer: SubscriptionOfferCard): string {
    return this.rowLinks.href(this.serviceSettingsTree(offer));
  }

  openServiceSettings(offer: SubscriptionOfferCard, event?: Event): void {
    this.rowLinks.open(this.serviceSettingsTree(offer), event);
  }
}
