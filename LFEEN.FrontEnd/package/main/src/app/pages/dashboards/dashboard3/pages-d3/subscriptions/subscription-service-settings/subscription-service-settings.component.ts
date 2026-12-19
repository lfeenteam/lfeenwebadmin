import { Component, DestroyRef, HostListener, NgZone, OnInit, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, Subject, Subscription, catchError, debounceTime, distinctUntilChanged, firstValueFrom, forkJoin, map, of } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import {
  ServiceSubscriber,
  SubscriptionBillingModel,
  SubscriptionCatalogItem,
  SubscriptionIntegrationField,
  SubscriptionPeriodOption,
  SubscriptionPricingItem,
  SubscriptionServiceFeature,
  SubscriptionTier,
} from '../interfaces/subscription.model';
import { PricingRowDialogComponent, PricingRowDialogData } from '../pricing-row-dialog/pricing-row-dialog.component';
import { PeriodOptionDialogComponent, PeriodOptionDialogData } from '../period-option-dialog/period-option-dialog.component';
import { IntegrationFieldDialogComponent, IntegrationFieldDialogData } from '../integration-field-dialog/integration-field-dialog.component';
import { ServiceFormDialogComponent, ServiceFormDialogData } from '../service-form-dialog/service-form-dialog.component';
import { BillingFieldsComponent } from '../billing-fields/billing-fields.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { formatLocalizedNumber, getVisiblePages } from 'src/app/utils/pagination.util';
import { formatApiDateLocal } from 'src/app/utils/date-format.util';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { LoginService } from '../../../services/login/login.service';
import { buildCatalogUpdate } from '../interfaces/catalog-update.util';
import { serviceVisual } from '../interfaces/service-visual.util';
import { STALE_DIALOG_RESULT, atLengthLimit, isCatalogConflict, resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { PricingStyle, pricingStyleOf } from '../interfaces/pricing-style.util';
import { periodText } from '../interfaces/period-text.util';
import { BillingFormValue, billingFieldsError, billingRequestFields } from '../interfaces/billing-fields.util';
import { MatDialog } from '@angular/material/dialog';
import { OfferConfirmDialogComponent, OfferConfirmDialogData } from '../../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { HasUnsavedChanges } from 'src/app/guards/unsaved-changes.guard';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { NumericInputDirective } from '../../../directives/numeric-input.directive';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

import { ServiceState, confirmServiceStateChange, stateChangeNeedsConfirm } from '../interfaces/service-state-confirm.util';

interface SubscriberRow {
  name: string;
  subtitle: string;
  planLabel: string;
  startDate: string;
  renewalDate: string;
  price: number | null;
  statusLabel: string;
  isActive: boolean;
  billingModel: SubscriptionBillingModel;
}

const TIER_KEY_PATTERN = /^[A-Za-z0-9_-]+$/;
/** Column sizes in the core DB: tier NameAr/NameEn nvarchar(200), Key nvarchar(100); feature TextAr/TextEn nvarchar(300). */
const TIER_NAME_MAX = 200;
const TIER_KEY_MAX = 100;
const FEATURE_TEXT_MAX = 300;

/** Filled in and within the column size (maxlength stops typing past it; this covers any other way in). */
const fitsText = (value: string, max: number): boolean => {
  const v = value.trim();
  return !!v && v.length <= max;
};
const SUBSCRIBERS_PAGE_SIZE = 10;

@Component({
  selector: 'app-subscription-service-settings',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule, BillingFieldsComponent, DashboardLoadingComponent, DashboardEmptyComponent, AppPluralPipe, NumericInputDirective],
  templateUrl: './subscription-service-settings.component.html',
  styleUrls: ['./subscription-service-settings.component.scss', './subscription-service-settings-layout.scss']
})
export class SubscriptionServiceSettingsComponent implements OnInit, HasUnsavedChanges {
  private readonly destroyRef = inject(DestroyRef);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private login = inject(LoginService);
  private subscriptionsService = inject(SubscriptionsService);

  /** Catalog key from the route. */
  serviceId = '';
  serviceIcon = 'settings';
  loading = true;
  /**
   * The catalog / pricing request failed and there's no loaded service to show. Kept apart from
   * "not found" so a 5xx or network error isn't reported as a wrong key (BUG-3352).
   */
  loadError = false;
  loadForbidden = false;
  saving = false;
  /**
   * Counting subscribers / waiting on the state-change dialog. A second Save is stopped in code, not
   * by disabling the button — MatDialog can't return focus to a disabled one after Esc / Cancel (BUG-4345).
   */
  confirmingState = false;

  catalogItem: SubscriptionCatalogItem | null = null;
  /** Every pricing row of this service, active or not (any row locks the billing style). */
  private servicePricing: SubscriptionPricingItem[] = [];
  /** Every period option of this service, active or not. */
  private serviceOptions: SubscriptionPeriodOption[] = [];

  /**
   * Loads for the service on screen. The component is reused when only :id changes in the URL,
   * so these are dropped on a switch — a late answer for the old service can't land on the new one.
   */
  private serviceRequests = new Subscription();

  ngOnInit(): void {
    this.subscriberSearch$
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.subscribersPage = 1;
        this.loadSubscribers();
      });

    // Follow :id — changing it in the address bar or with back/forward keeps this instance alive.
    this.route.paramMap.pipe(
      map(p => p.get('id') ?? ''),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(id => {
      this.resetForService(id);
      this.load();
    });

    this.destroyRef.onDestroy(() => this.serviceRequests.unsubscribe());
  }

  /** Clears everything of the previous service, so nothing (above all Save) can act on it while the new one loads. */
  private resetForService(id: string): void {
    this.serviceRequests.unsubscribe();
    this.serviceRequests = new Subscription();
    this.subscribersRequest = undefined;
    this.dialog.closeAll();

    this.serviceId = id;
    this.leavingAfterSave = false;
    this.confirmingState = false;
    this.serviceIcon = serviceVisual(id).icon;
    this.heroLogoBroken = false;
    this.loadError = false;
    this.loadForbidden = false;
    this.catalogItem = null;
    this.servicePricing = [];
    this.serviceOptions = [];
    this.serviceState = this.originalState = 'active';
    this.billing = this.billingOf(null);
    this.packPrice = null;
    this.messagesPerPack = null;

    this.periodOptions = [];
    this.periodOptionsLoading = false;
    this.integrationFields = [];
    this.integrationLoading = false;
    this.features = [];
    this.featuresLoading = false;
    this.addingFeature = false;
    this.newFeature = { textAr: '', textEn: '' };
    this.tiers = [];
    this.tiersLoading = false;
    this.addingTier = false;
    this.newTier = this.emptyTier();

    this.subscribers = [];
    this.subscribersLoading = false;
    this.subscribersPage = 1;
    this.subscribersTotalPages = 1;
    if (this.subscriberSearch) {
      this.subscriberSearch = '';
      this.subscriberSearch$.next('');
    }
  }

  load(): void {
    this.loading = true;
    this.loadError = false;
    this.loadForbidden = false;
    this.serviceRequests.add(forkJoin({
      catalog: this.subscriptionsService.getCatalog(),
      pricing: this.subscriptionsService.getPricing(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ catalog, pricing }) => {
        const item = catalog.find(c => c.key === this.serviceId) ?? null;
        this.catalogItem = item;
        this.loading = false;
        if (!item) return;

        this.serviceIcon = serviceVisual(item.key, item.categoryLabel).icon;
        this.serviceState = this.originalState = this.stateOf(item);
        this.billing = this.billingOf(item);
        this.servicePricing = pricing.filter(p => p.subscriptionServiceId === item.id);
        this.applyMessagePack();
        this.loadPeriodOptions();
        this.loadIntegrationFields();
        this.loadSubscribers();
        this.loadFeatures();
        this.loadTiers();
      },
      error: err => {
        this.loading = false;
        // A reload after editing the details keeps the service already on screen and only
        // says it failed; with nothing loaded yet, the page shows the error state and a retry.
        if (this.catalogItem) {
          this.toastr.error(resolveSubscriptionError(err, this.translate));
          return;
        }
        this.loadError = true;
        this.loadForbidden = (err as { status?: number })?.status === 403;
      },
    }));
  }

  get serviceFound(): boolean {
    return !!this.catalogItem;
  }

  get serviceName(): string {
    const item = this.catalogItem;
    if (!item) return '';
    return this.currentLang === 'en' ? item.nameEn : item.nameAr;
  }

  get logoUrl(): string | null {
    return this.catalogItem?.logoUrl ?? null;
  }

  get serviceDescription(): string {
    const item = this.catalogItem;
    if (!item) return '';
    return ((this.currentLang === 'en' ? item.descriptionEn : item.descriptionAr) || item.descriptionAr || item.descriptionEn || '').trim();
  }

  /** Pricing section heading follows the billing style it prices. */
  get pricingTitleKey(): string {
    switch (this.pricingStyle) {
      case 'Package': return 'd3.periodOption.title';
      case 'Transaction': return 'd3.transactionRate.title';
      case 'MessagePack': return 'd3.smsPricing.title';
      default: return 'd3.subscriptions.serviceSettings.steps.pricing.title';
    }
  }

  get pricingDescKey(): string {
    switch (this.pricingStyle) {
      case 'Package': return 'd3.periodOption.desc';
      case 'Transaction': return 'd3.transactionRate.desc';
      case 'MessagePack': return 'd3.smsPricing.desc';
      default: return `d3.billingFields.noPricing.${this.billing.billingModel}`;
    }
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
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

  fmtAmount(value: number): string {
    return value.toLocaleString(appLocale(this.currentLang), { maximumFractionDigits: 2 });
  }

  fmtPrecise(value: number): string {
    return value.toLocaleString(appLocale(this.currentLang), { maximumFractionDigits: 4 });
  }

  // ── Permissions (hide what the admin can't do rather than wait for a 403) ──
  private hasPermission(code: string): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === code);
  }

  get canManageCatalog(): boolean {
    return this.hasPermission('subscriptions.managecatalog');
  }

  get canManagePricing(): boolean {
    return this.hasPermission('subscriptions.managepricing');
  }

  get canManageTiers(): boolean {
    return this.hasPermission('subscriptions.managetiers');
  }

  /** The page's Save sends the catalog (state + billing) and the message pack price (BUG-2739). */
  get canSaveSettings(): boolean {
    return this.canManageCatalog || this.canManagePricing;
  }

  // ── Service state (catalog isActive / isAvailable) ──────────
  serviceState: ServiceState = 'active';
  private originalState: ServiceState = 'active';

  readonly stateOptions: { value: ServiceState; labelKey: string }[] = [
    { value: 'active', labelKey: 'd3.subscriptions.serviceSettings.state.active' },
    { value: 'suspended', labelKey: 'd3.subscriptions.serviceSettings.state.suspended' },
    { value: 'stopped', labelKey: 'd3.subscriptions.serviceSettings.state.stopped' },
  ];

  get currentStateOption() {
    return this.stateOptions.find(o => o.value === this.serviceState) ?? this.stateOptions[0];
  }

  private stateOf(item: SubscriptionCatalogItem): ServiceState {
    if (!item.isActive) return 'stopped';
    return item.isAvailable ? 'active' : 'suspended';
  }

  // ── Billing (catalog billingModel / billingStyle / setup fee / trial) ──
  /** The form's current choice — the saved values are on catalogItem until Save. */
  billing: BillingFormValue = this.billingOf(null);

  private billingOf(item: SubscriptionCatalogItem | null): BillingFormValue {
    return {
      billingModel: item?.billingModel ?? 'Paid',
      billingStyle: item?.billingStyle ?? null,
      hasSetupFee: item?.hasSetupFee ?? false,
      setupFeePrice: item?.setupFeePrice ?? null,
      hasTrial: item?.hasTrial ?? false,
      trialDurationDays: item?.trialDurationDays ?? null,
      trialTransactionCount: item?.trialTransactionCount ?? null,
    };
  }

  get isPaidService(): boolean {
    return this.billing.billingModel === 'Paid';
  }

  /**
   * The backend locks the style once any pricing row or period option exists for the service.
   * Only a style that's actually saved can be locked: a service priced before styles existed
   * (old rows, no style yet) still has to get one picked, or it could never be saved.
   */
  get billingStyleLocked(): boolean {
    return !!this.catalogItem?.billingStyle && (this.servicePricing.length > 0 || this.serviceOptions.length > 0);
  }

  /**
   * The same check the overview counts as misconfigured, for this one service: a Paid service
   * with no active price, or a Free / BuiltIn one with active pricing or tiers left over.
   * Judged on the saved catalog values, not the unsaved form.
   */
  get misconfiguredKey(): string | null {
    const item = this.catalogItem;
    if (!item || this.loading) return null;
    const activeRows = this.servicePricing.some(p => p.isActive);
    const activeOptions = this.serviceOptions.some(o => o.isActive);
    if (item.billingModel !== 'Paid') {
      return activeRows || activeOptions || this.tiers.some(t => t.isActive)
        ? 'd3.subscriptions.serviceSettings.misconfigured.leftoverPricing'
        : null;
    }
    if (this.periodOptionsLoading) return null;
    const style = pricingStyleOf(item, this.servicePricing);
    const priced = style === 'Package' ? activeOptions
      : style === 'Transaction' ? this.transactionRates.length > 0
      : style === 'MessagePack' ? !!this.activePack
      : true;
    return priced ? null : 'd3.subscriptions.serviceSettings.misconfigured.noPrice';
  }

  get isBuiltInService(): boolean {
    return this.catalogItem?.billingModel === 'BuiltIn';
  }

  // ── Layout helpers (display only) ──

  readonly stateDescKeys: Record<ServiceState, string> = {
    active: 'd3.subscriptions.serviceSettings.state.activeDesc',
    suspended: 'd3.subscriptions.serviceSettings.state.suspendedDesc',
    stopped: 'd3.subscriptions.serviceSettings.state.stoppedDesc',
  };

  pickState(value: ServiceState): void {
    if (this.canManageCatalog) this.serviceState = value;
  }

  /** The logo URL failed to load — the hero falls back to the service icon (reset per service). */
  heroLogoBroken = false;

  get categoryText(): string {
    return this.catalogItem?.categoryLabel || '';
  }

  /** How many prices the service has, in the unit its billing style uses. */
  get priceCount(): number {
    switch (this.pricingStyle) {
      case 'Package': return this.periodOptions.length;
      case 'Transaction': return this.transactionRates.length;
      case 'MessagePack': return this.packPrice !== null && this.messagesPerPack !== null ? 1 : 0;
      default: return 0;
    }
  }

  /**
   * The sticky step bar: one entry per section, with its setup state.
   * A note with `noteCount` is a plural key (one / two / few / many / other) shown through appPlural.
   */
  get setupSteps(): { id: string; titleKey: string; state: 'ok' | 'todo' | 'opt' | 'skip' | 'info'; noteKey: string; noteCount?: number }[] {
    const s = 'd3.subscriptions.serviceSettings.steps.state.';
    const l = 'd3.subscriptions.serviceSettings.layout.';
    const pricing = !this.isPaidService ? { state: 'skip' as const, noteKey: s + 'skipped' }
      : this.misconfiguredKey === 'd3.subscriptions.serviceSettings.misconfigured.noPrice' || !this.priceCount
        ? { state: 'todo' as const, noteKey: s + 'todo' }
        : { state: 'ok' as const, noteKey: l + 'pricesCount', noteCount: this.priceCount };
    return [
      { id: 'ss-sec-billing', titleKey: l + 'stepBilling', ...(this.billingError ? { state: 'todo' as const, noteKey: s + 'todo' } : { state: 'ok' as const, noteKey: s + 'done' }) },
      { id: 'ss-sec-pricing', titleKey: l + 'stepPricing', ...pricing },
      { id: 'ss-sec-integration', titleKey: l + 'stepIntegration',
        ...(this.integrationFields.length
          ? { state: 'ok' as const, noteKey: l + 'fieldsCount', noteCount: this.integrationFields.length }
          : { state: (this.isBuiltInService ? 'skip' : 'opt') as 'skip' | 'opt', noteKey: s + (this.isBuiltInService ? 'skipped' : 'optional') }) },
      { id: 'ss-sec-details', titleKey: l + 'stepDetails',
        ...(this.serviceDescription
          ? { state: 'ok' as const, noteKey: s + 'done' }
          : { state: 'opt' as const, noteKey: l + 'noDescription' }) },
      { id: 'ss-sec-subscribers', titleKey: l + 'stepSubscribers', state: 'info' as const, noteKey: l + 'report' },
    ];
  }

  /** The billing form opens on demand; a summary shows otherwise (it is forced open while billingError is set). */
  billingOpen = false;

  /** "Setup fee 50 · 14-day trial" style line for the billing summary. */
  get addonsSummary(): string {
    const b = this.billing;
    const t = (key: string) => this.translate.instant(key);
    const parts: string[] = [];
    if (b.hasSetupFee) parts.push(`${t('d3.billingFields.setupFee')}${b.setupFeePrice ? ' ' + this.fmtAmount(b.setupFeePrice) : ''}`);
    if (b.hasTrial) parts.push(t('d3.billingFields.trial'));
    return parts.length ? parts.join(' · ') : t('d3.subscriptions.serviceSettings.layout.noAddons');
  }

  /** Steps done (finished or not needed) out of the four setup steps. */
  get setupDone(): number {
    return this.setupSteps.slice(0, 4).filter(st => st.state === 'ok' || st.state === 'skip' || st.state === 'opt').length;
  }

  /** Circumference of the progress ring (r = 22). */
  readonly ringLength = 2 * Math.PI * 22;

  get lowestOptionPrice(): number | null {
    return this.periodOptions.length ? Math.min(...this.periodOptions.map(o => o.price)) : null;
  }

  activeStep = 'ss-sec-billing';
  private readonly zone = inject(NgZone);

  scrollToStep(id: string): void {
    this.activeStep = id;
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  /** Highlights the step whose section is at the top. The page scrolls inside the shell, so listen in the capture phase. */
  private readonly stepSpy = afterNextRender(() => {
    const onScroll = () => {
      let current = this.setupSteps[0].id;
      for (const st of this.setupSteps) {
        const el = document.getElementById(st.id);
        if (el && el.getBoundingClientRect().top < 180) current = st.id;
      }
      if (current !== this.activeStep) this.zone.run(() => (this.activeStep = current));
    };
    this.zone.runOutsideAngular(() => document.addEventListener('scroll', onScroll, true));
    this.destroyRef.onDestroy(() => document.removeEventListener('scroll', onScroll, true));
  });

  get billingError(): string | null {
    return billingFieldsError(this.billing);
  }

  /** Which pricing section is shown — follows the form, so a style picked before Save shows its section. */
  get pricingStyle(): PricingStyle {
    const item = this.catalogItem;
    if (!item) return 'none';
    return pricingStyleOf({ key: item.key, billingModel: this.billing.billingModel, billingStyle: this.billing.billingStyle }, this.servicePricing);
  }

  /** Prices can only be added once the style the form shows is the saved one. */
  get pricingNeedsSave(): boolean {
    const item = this.catalogItem;
    return !!item && (item.billingModel !== this.billing.billingModel || (item.billingStyle ?? null) !== this.billing.billingStyle);
  }

  private get savedBillingModel(): SubscriptionBillingModel {
    return this.catalogItem?.billingModel ?? 'Paid';
  }

  private get billingChanged(): boolean {
    const item = this.catalogItem;
    if (!item) return false;
    const now = billingRequestFields(this.billing);
    const saved = billingRequestFields(this.billingOf(item));
    return this.billing.billingModel !== item.billingModel
      || (Object.keys(now) as (keyof typeof now)[]).some(k => now[k] !== saved[k]);
  }

  // ── Integration fields (GET/POST /integration-fields, deactivate) ──
  integrationFields: SubscriptionIntegrationField[] = [];
  integrationLoading = false;
  deactivatingFieldId: number | null = null;

  fieldLabel(field: SubscriptionIntegrationField): string {
    return (this.currentLang === 'en' ? field.labelEn : field.labelAr) || field.key;
  }

  fieldTypeLabel(type: string): string {
    const key = `d3.subscriptions.serviceSettings.integration.types.${type}`;
    const translated = this.translate.instant(key);
    return translated === key ? type : translated;
  }

  private loadIntegrationFields(): void {
    if (!this.catalogItem) return;
    this.integrationLoading = true;
    this.serviceRequests.add(this.subscriptionsService.getIntegrationFields(this.catalogItem.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: fields => {
          // Deactivated fields stay in the response for history; only live ones are listed.
          this.integrationFields = (fields ?? [])
            .filter(f => f.isActive !== false)
            .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
          this.integrationLoading = false;
        },
        error: err => {
          this.integrationFields = [];
          this.integrationLoading = false;
          this.toastr.error(resolveSubscriptionError(err, this.translate));
        },
      }));
  }

  startAddField(): void {
    const item = this.catalogItem;
    if (!item || !this.canManageCatalog) return;
    this.dialog.open(IntegrationFieldDialogComponent, {
      width: '520px',
      maxWidth: '94vw',
      data: {
        subscriptionServiceId: item.id,
        existingKeys: this.integrationFields.map(f => f.key),
      } as IntegrationFieldDialogData,
    }).afterClosed().subscribe((created?: SubscriptionIntegrationField) => {
      if (!created) return;
      this.integrationFields = [...this.integrationFields, created];
      this.toastr.success(this.translate.instant('d3.integrationField.saved'));
    });
  }

  // There's no edit, delete or reactivate endpoint — a field is deactivated and recreated to change
  // it, so deactivating is confirmed first.
  deactivateField(field: SubscriptionIntegrationField): void {
    if (this.deactivatingFieldId !== null || !this.canManageCatalog) return;
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.subscriptions.serviceSettings.integration.deactivateTitle',
        message: 'd3.subscriptions.serviceSettings.integration.deactivateMessage',
        messageParams: { name: this.fieldLabel(field) },
        confirmLabel: 'd3.subscriptions.serviceSettings.integration.deactivate',
        icon: 'ban',
        tone: 'warning',
      } as OfferConfirmDialogData,
    }).afterClosed().subscribe(confirmed => {
      if (!confirmed || this.deactivatingFieldId !== null) return;
      this.deactivatingFieldId = field.id;
      this.subscriptionsService.deactivateIntegrationField(field.id).subscribe({
        next: () => {
          this.deactivatingFieldId = null;
          this.integrationFields = this.integrationFields.filter(f => f.id !== field.id);
          this.toastr.success(this.translate.instant('d3.subscriptions.serviceSettings.integration.deactivated'));
        },
        error: err => {
          this.deactivatingFieldId = null;
          this.toastr.error(resolveSubscriptionError(err, this.translate));
        },
      });
    });
  }

  // ── Subscribers (GET /{id}/subscribers — server search + paging) ──
  subscribers: SubscriberRow[] = [];
  subscribersLoading = false;
  subscriberSearch = '';
  subscribersPage = 1;
  subscribersTotalPages = 1;
  private subscriberSearch$ = new Subject<string>();
  private subscribersRequest?: Subscription;

  /**
   * A message balance has no term, and some lines come back without dates at all — then the
   * start / expiry columns would only show "-" and "no expiry", so they're left out.
   */
  get showSubscriberDates(): boolean {
    if (this.pricingStyle === 'MessagePack') return false;
    return !this.subscribers.length || this.subscribers.some(s => s.startDate !== '-' || s.renewalDate !== '-');
  }

  get subscriberPages(): (number | '...')[] {
    return getVisiblePages(this.subscribersPage, this.subscribersTotalPages);
  }

  onSubscriberSearchChange(value: string): void {
    this.subscriberSearch = value;
    this.subscriberSearch$.next(value.trim());
  }

  changeSubscribersPage(page: number): void {
    if (page < 1 || page > this.subscribersTotalPages || page === this.subscribersPage) return;
    this.subscribersPage = page;
    this.loadSubscribers();
  }

  private loadSubscribers(): void {
    if (!this.catalogItem) return;
    this.subscribersRequest?.unsubscribe();
    this.subscribersLoading = true;
    this.subscribersRequest = this.subscriptionsService.getServiceSubscribers(this.catalogItem.id, {
      search: this.subscriberSearch.trim() || undefined,
      pageNumber: this.subscribersPage,
      pageSize: SUBSCRIBERS_PAGE_SIZE,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: page => {
        this.subscribers = page.data.map(s => this.toSubscriberRow(s));
        this.subscribersTotalPages = page.totalPages;
        this.subscribersLoading = false;
      },
      error: err => {
        this.subscribers = [];
        this.subscribersTotalPages = 1;
        this.subscribersLoading = false;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
      },
    });
    this.serviceRequests.add(this.subscribersRequest);
  }

  private toSubscriberRow(s: ServiceSubscriber): SubscriberRow {
    // propertyName is null for account-wide subscriptions — the merchant is then the "facility".
    const merchant = s.merchantName?.trim() || '';
    const property = s.propertyName?.trim() || '';
    return {
      name: property || merchant || '-',
      subtitle: property ? [merchant, s.propertyClassification?.trim()].filter(Boolean).join(' · ') : (s.propertyClassification?.trim() || ''),
      planLabel: [s.tierName?.trim(), periodText(s.periodLabel, s.period)].filter(Boolean).join(' · ') || '-',
      startDate: formatApiDateLocal(s.startDate, this.currentLang) ?? '-',
      renewalDate: formatApiDateLocal(s.expiresAt, this.currentLang) ?? '-',
      price: typeof s.price === 'number' ? s.price : null,
      statusLabel: s.statusLabel?.trim() || s.status || '-',
      isActive: (s.status ?? '').toLowerCase() === 'active',
      billingModel: s.billingModel ?? 'Paid',
    };
  }

  // ── Package: period options (GET/POST/PUT /period-options, deactivate) ──
  periodOptions: SubscriptionPeriodOption[] = [];
  periodOptionsLoading = false;
  deactivatingOptionId: number | null = null;

  private loadPeriodOptions(): void {
    if (!this.catalogItem) return;
    this.periodOptionsLoading = true;
    this.serviceRequests.add(this.subscriptionsService.getPeriodOptions(this.catalogItem.id)
      .pipe(catchError(err => {
        this.toastr.error(resolveSubscriptionError(err, this.translate));
        return of([] as SubscriptionPeriodOption[]);
      }), takeUntilDestroyed(this.destroyRef))
      .subscribe(options => {
        this.serviceOptions = options ?? [];
        // Superseded and retired rows stay in the response for history; only the live offer is listed.
        this.periodOptions = this.serviceOptions
          .filter(o => o.isActive)
          .sort((a, b) => a.displayOrder - b.displayOrder || a.durationInDays - b.durationInDays);
        this.periodOptionsLoading = false;
      }));
  }

  /**
   * The live option with the highest discount — the merchant catalog badges it "best value"
   * (isBestValue there); worked out the same way here so the admin sees it too.
   */
  get bestValueOptionId(): number | null {
    let best: SubscriptionPeriodOption | null = null;
    for (const o of this.periodOptions) {
      if (!(o.discountPercent != null && o.discountPercent > 0)) continue;
      if (!best || o.discountPercent > (best.discountPercent ?? 0)) best = o;
    }
    return best?.id ?? null;
  }

  optionName(o: SubscriptionPeriodOption): string {
    return (this.currentLang === 'en' ? o.nameEn : o.nameAr) || o.nameAr || o.nameEn;
  }

  optionTierName(o: SubscriptionPeriodOption): string {
    return o.tierName?.trim() || this.tierNameById(o.subscriptionServiceTierId);
  }

  openPeriodOption(option?: SubscriptionPeriodOption): void {
    if (!this.catalogItem || !this.canManagePricing) return;
    this.ensureBillingSaved(() => this.openPeriodOptionDialog(option));
  }

  private openPeriodOptionDialog(option?: SubscriptionPeriodOption): void {
    const item = this.catalogItem;
    if (!item) return;
    const maxOrder = this.periodOptions.reduce((m, o) => Math.max(m, o.displayOrder), 0);
    this.dialog.open(PeriodOptionDialogComponent, {
      width: '560px',
      maxWidth: '94vw',
      data: {
        subscriptionServiceId: item.id,
        tiers: this.activeTiers,
        option: option ?? null,
        nextDisplayOrder: maxOrder + 10,
      } as PeriodOptionDialogData,
    }).afterClosed().subscribe(saved => {
      if (!saved) return;
      // 'stale': the option changed since the list loaded (409) — its message was shown; reload only.
      if (saved !== STALE_DIALOG_RESULT) this.toastr.success(this.translate.instant('d3.periodOption.saved'));
      this.loadPeriodOptions();
    });
  }

  deactivatePeriodOption(option: SubscriptionPeriodOption): void {
    if (this.deactivatingOptionId !== null || !this.canManagePricing) return;
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.periodOption.deactivateTitle',
        message: 'd3.periodOption.deactivateMessage',
        confirmLabel: 'd3.periodOption.deactivate',
        icon: 'player-pause',
        tone: 'warning',
      } as OfferConfirmDialogData,
    }).afterClosed().subscribe(confirmed => {
      if (!confirmed) return;
      this.deactivatingOptionId = option.id;
      this.subscriptionsService.deactivatePeriodOption(option.id).subscribe({
        next: () => {
          this.deactivatingOptionId = null;
          this.loadPeriodOptions();
        },
        error: err => {
          this.deactivatingOptionId = null;
          this.toastr.error(resolveSubscriptionError(err, this.translate));
        },
      });
    });
  }

  // ── Transaction: per-operation rate (POST /pricing, period None) ──
  get transactionRates(): SubscriptionPricingItem[] {
    return this.servicePricing.filter(p => p.isActive && p.period === 'None');
  }

  rateTierName(row: SubscriptionPricingItem): string {
    return row.tierName?.trim() || this.tierNameById(row.subscriptionServiceTierId);
  }

  ratePercent(row: SubscriptionPricingItem): number | null {
    return row.usageUnitType === 'PercentageOfValue' && typeof row.usageUnitPrice === 'number' ? row.usageUnitPrice * 100 : null;
  }

  openTransactionRate(): void {
    if (!this.catalogItem || !this.canManagePricing) return;
    this.ensureBillingSaved(() => this.openTransactionRateDialog());
  }

  private openTransactionRateDialog(): void {
    const item = this.catalogItem;
    if (!item) return;
    this.dialog.open(PricingRowDialogComponent, {
      width: '520px',
      maxWidth: '94vw',
      data: {
        subscriptionServiceId: item.id,
        tiers: this.activeTiers,
        activeRates: this.transactionRates,
      } as PricingRowDialogData,
    }).afterClosed().subscribe(saved => {
      if (!saved) return;
      this.toastr.success(this.translate.instant('d3.pricingRow.saved'));
      this.reloadPricing();
    });
  }

  private reloadPricing(): void {
    const item = this.catalogItem;
    if (!item) return;
    this.serviceRequests.add(this.subscriptionsService.getPricing().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: pricing => {
        this.servicePricing = pricing.filter(p => p.subscriptionServiceId === item.id);
        this.applyMessagePack();
      },
      error: err => this.toastr.error(resolveSubscriptionError(err, this.translate)),
    }));
  }

  // ── MessagePack (POST /pricing, period MessagePack) ─────────
  /** Pack price; null = not priced yet. */
  packPrice: number | null = null;
  /** Messages in one pack — also the smallest top-up a merchant can buy. */
  messagesPerPack: number | null = null;

  private get activePack(): SubscriptionPricingItem | undefined {
    const packs = this.servicePricing.filter(p => p.isActive && p.period === 'MessagePack');
    return packs.find(p => p.subscriptionServiceTierId == null) ?? packs[0];
  }

  private applyMessagePack(): void {
    const pack = this.activePack;
    this.packPrice = pack?.price ?? null;
    this.messagesPerPack = pack?.messagesPerPack ?? null;
  }

  get packPriceInvalid(): boolean {
    return this.packPrice !== null && !(this.packPrice > 0);
  }

  get messagesPerPackInvalid(): boolean {
    const n = this.messagesPerPack;
    return n !== null && !(Number.isInteger(n) && n >= 1);
  }

  /** A pack row needs both values — one without the other can't be saved. */
  get packIncomplete(): boolean {
    return (this.packPrice === null) !== (this.messagesPerPack === null);
  }

  get pricePerMessage(): number | null {
    if (this.packPrice === null || this.messagesPerPack === null) return null;
    if (this.packPriceInvalid || this.messagesPerPackInvalid) return null;
    return this.packPrice / this.messagesPerPack;
  }

  private packPricingRequest(): Observable<unknown> | null {
    const item = this.catalogItem;
    if (!item || this.pricingStyle !== 'MessagePack' || this.packPrice === null || this.messagesPerPack === null) return null;
    const row = this.activePack;
    if (row && row.price === this.packPrice && row.messagesPerPack === this.messagesPerPack) return null;
    return this.subscriptionsService.setPricing({
      subscriptionServiceId: item.id,
      subscriptionServiceTierId: row?.subscriptionServiceTierId ?? null,
      period: 'MessagePack',
      price: this.packPrice,
      usageUnitType: null,
      usageUnitPrice: null,
      usageMaxFeeAmount: null,
      messagesPerPack: this.messagesPerPack,
      currencyCode: row?.currencyCode ?? 'SAR',
    });
  }

  get packInvalid(): boolean {
    return this.pricingStyle === 'MessagePack' && (this.packPriceInvalid || this.messagesPerPackInvalid || this.packIncomplete);
  }

  // ── Service details (name, description, logo, category, order) ──
  editDetails(): void {
    const item = this.catalogItem;
    if (!item || !this.canManageCatalog) return;
    this.dialog.open(ServiceFormDialogComponent, {
      width: '1000px',
      maxWidth: '95vw',
      ariaLabelledBy: 'service-form-title',
      data: { mode: 'edit', item } as ServiceFormDialogData,
    }).afterClosed().subscribe(saved => {
      if (!saved) return;
      // 'stale': the dialog's save was refused (409) — its message was shown there; reload only.
      if (saved !== STALE_DIALOG_RESULT) this.toastr.success(this.translate.instant('d3.subscriptions.serviceSettings.saved'));
      this.load();
    });
  }

  // ── Catalog card features (GET/POST /features, deactivate) ──
  features: SubscriptionServiceFeature[] = [];
  featuresLoading = false;
  addingFeature = false;
  savingFeature = false;
  deactivatingFeatureId: number | null = null;
  newFeature = { textAr: '', textEn: '' };
  readonly featureTextMax = FEATURE_TEXT_MAX;
  /** BUG-3669: shows "at most N characters" once a field reaches its column size. */
  readonly atLimit = atLengthLimit;

  featureText(f: SubscriptionServiceFeature): string {
    return (this.currentLang === 'en' ? f.textEn : f.textAr) || f.textAr || f.textEn;
  }

  get canSaveFeature(): boolean {
    return !this.savingFeature
      && fitsText(this.newFeature.textAr, FEATURE_TEXT_MAX) && fitsText(this.newFeature.textEn, FEATURE_TEXT_MAX);
  }

  private loadFeatures(): void {
    if (!this.catalogItem) return;
    this.featuresLoading = true;
    this.serviceRequests.add(this.subscriptionsService.getFeatures(this.catalogItem.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.features = (list ?? [])
          .filter(f => f.isActive !== false)
          .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
        this.featuresLoading = false;
      },
      error: err => {
        this.features = [];
        this.featuresLoading = false;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
      },
    }));
  }

  startAddFeature(): void {
    if (!this.canManageCatalog) return;
    this.newFeature = { textAr: '', textEn: '' };
    this.addingFeature = true;
  }

  cancelAddFeature(): void {
    if (!this.savingFeature) this.addingFeature = false;
  }

  saveFeature(): void {
    if (!this.catalogItem || !this.canSaveFeature || !this.canManageCatalog) return;
    this.savingFeature = true;
    this.subscriptionsService.createFeature({
      subscriptionServiceId: this.catalogItem.id,
      textAr: this.newFeature.textAr.trim(),
      textEn: this.newFeature.textEn.trim(),
    }).subscribe({
      next: created => {
        this.savingFeature = false;
        this.addingFeature = false;
        this.features = [...this.features, created];
      },
      error: err => {
        this.savingFeature = false;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
      },
    });
  }

  // No update endpoint — changing the wording means deactivating and adding a new one.
  // Hiding can't be undone (no reactivate endpoint), so it's confirmed first — like retiring a period.
  deactivateFeature(f: SubscriptionServiceFeature): void {
    if (this.deactivatingFeatureId !== null || !this.canManageCatalog) return;
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.serviceFeatures.deactivateTitle',
        message: 'd3.serviceFeatures.deactivateMessage',
        messageParams: { name: this.featureText(f) },
        confirmLabel: 'd3.serviceFeatures.deactivate',
        icon: 'eye-off',
        tone: 'warning',
      } as OfferConfirmDialogData,
    }).afterClosed().subscribe(confirmed => {
      if (!confirmed || this.deactivatingFeatureId !== null) return;
      this.deactivatingFeatureId = f.id;
      this.subscriptionsService.deactivateFeature(f.id).subscribe({
        next: () => {
          this.deactivatingFeatureId = null;
          this.features = this.features.filter(x => x.id !== f.id);
          this.toastr.success(this.translate.instant('d3.serviceFeatures.deactivated'));
        },
        error: err => {
          this.deactivatingFeatureId = null;
          this.toastr.error(resolveSubscriptionError(err, this.translate));
        },
      });
    });
  }

  // ── Tiers (GET/POST /tiers — no update endpoint) ────────────
  tiers: SubscriptionTier[] = [];
  tiersLoading = false;
  addingTier = false;
  savingTier = false;
  newTier = this.emptyTier();

  private emptyTier(): { key: string; nameAr: string; nameEn: string; isDefault: boolean } {
    return { key: '', nameAr: '', nameEn: '', isDefault: false };
  }

  tierName(t: SubscriptionTier): string {
    return (this.currentLang === 'en' ? t.nameEn : t.nameAr) || t.key;
  }

  private tierNameById(id: number | null): string {
    const tier = id === null ? this.tiers.find(t => t.isDefault) : this.tiers.find(t => t.id === id);
    return tier ? this.tierName(tier) : this.translate.instant('d3.pricingRow.defaultTier');
  }

  get activeTiers(): SubscriptionTier[] {
    return this.tiers.filter(t => t.isActive);
  }

  get newTierKeyInvalid(): boolean {
    const key = this.newTier.key.trim();
    return !!key && (!TIER_KEY_PATTERN.test(key) || this.tiers.some(t => t.key === key));
  }

  get canSaveTier(): boolean {
    const t = this.newTier;
    return !this.savingTier && fitsText(t.key, TIER_KEY_MAX) && !this.newTierKeyInvalid
      && fitsText(t.nameAr, TIER_NAME_MAX) && fitsText(t.nameEn, TIER_NAME_MAX);
  }

  readonly tierNameMax = TIER_NAME_MAX;
  readonly tierKeyMax = TIER_KEY_MAX;

  private loadTiers(): void {
    if (!this.catalogItem) return;
    this.tiersLoading = true;
    this.serviceRequests.add(this.subscriptionsService.getTiers(this.catalogItem.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        // Tiers of a service switched to free/built-in come back inactive — they're shown muted.
        this.tiers = [...(list ?? [])].sort((a, b) => a.displayOrder - b.displayOrder);
        this.tiersLoading = false;
      },
      error: err => {
        this.tiers = [];
        this.tiersLoading = false;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
      },
    }));
  }

  startAddTier(): void {
    if (!this.canManageTiers) return;
    this.newTier = this.emptyTier();
    this.addingTier = true;
  }

  cancelAddTier(): void {
    if (!this.savingTier) this.addingTier = false;
  }

  saveTier(): void {
    const item = this.catalogItem;
    if (!item || !this.canSaveTier || !this.canManageTiers) return;
    this.savingTier = true;
    const maxOrder = this.tiers.reduce((m, t) => Math.max(m, t.displayOrder), 0);
    this.subscriptionsService.createTier({
      subscriptionServiceId: item.id,
      key: this.newTier.key.trim(),
      nameAr: this.newTier.nameAr.trim(),
      nameEn: this.newTier.nameEn.trim(),
      isDefault: this.newTier.isDefault,
      displayOrder: maxOrder + 10,
    }).subscribe({
      next: () => {
        this.savingTier = false;
        this.addingTier = false;
        this.loadTiers();
      },
      error: err => {
        this.savingTier = false;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
      },
    });
  }

  // ── Unsaved inline drafts (BUG-2271) ───────────────────────
  // A new feature / tier has its own Save (its own endpoint); the page's Save doesn't send it.
  // So a typed but unsaved one is asked about instead of being dropped silently.

  /** A new feature or tier form is open with something typed in it. */
  get hasUnsavedDraft(): boolean {
    const f = this.newFeature;
    const t = this.newTier;
    return (this.addingFeature && !!(f.textAr.trim() || f.textEn.trim()))
      || (this.addingTier && !!(t.key.trim() || t.nameAr.trim() || t.nameEn.trim()));
  }

  private discardDrafts(): void {
    this.addingFeature = false;
    this.newFeature = { textAr: '', textEn: '' };
    this.addingTier = false;
    this.newTier = this.emptyTier();
  }

  private confirmDraftDiscard(messageKey: string, confirmKey: string): Promise<boolean> {
    return firstValueFrom(this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.subscriptions.serviceSettings.unsavedDraft.title',
        message: messageKey,
        confirmLabel: confirmKey,
        icon: 'alert-triangle',
        tone: 'warning',
      } as OfferConfirmDialogData,
    }).afterClosed()).then(confirmed => !!confirmed);
  }

  /** Set once Save went through, so the redirect back to the list isn't asked about. */
  private leavingAfterSave = false;

  /** What the page's Save sends (state, billing, message pack) differs from what's saved (BUG-3379). */
  private get settingsDirty(): boolean {
    if (!this.catalogItem || !this.canSaveSettings) return false;
    return this.serviceState !== this.originalState || this.billingChanged || this.packChanged;
  }

  /** Unlike packPricingRequest(), a cleared field counts too. */
  private get packChanged(): boolean {
    if (this.pricingStyle !== 'MessagePack') return false;
    const row = this.activePack;
    return this.packPrice !== (row?.price ?? null) || this.messagesPerPack !== (row?.messagesPerPack ?? null);
  }

  hasUnsavedChanges(): boolean {
    return !this.leavingAfterSave && (this.hasUnsavedDraft || this.settingsDirty);
  }

  /** Leaving the page (sidebar, back, breadcrumb…) with unsaved settings or a typed draft. */
  confirmDiscard(): Promise<boolean> {
    const ask = this.settingsDirty
      ? confirmLeaveUnsaved(this.dialog)
      : this.confirmDraftDiscard(
          'd3.subscriptions.serviceSettings.unsavedDraft.leaveMessage',
          'd3.subscriptions.serviceSettings.unsavedDraft.leaveConfirm',
        );
    return ask.then(leave => {
      if (leave) this.discardDrafts();
      return leave;
    });
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  // ── Save (state + billing via PUT /catalog, then the message pack price) ──
  goBack(): void {
    const lang = this.router.url.split('/')[1] || 'ar';
    this.router.navigate([lang, 'd3', 'subscriptions', 'settings']);
  }

  private catalogRequest(): Observable<unknown> | null {
    const item = this.catalogItem;
    if (!item) return null;
    const stateChanged = this.serviceState !== this.originalState;
    if (!stateChanged && !this.billingChanged) return null;

    return this.subscriptionsService.updateCatalogItem(item.id, buildCatalogUpdate(item, {
      isActive: this.serviceState !== 'stopped',
      // Stopping a service doesn't touch isAvailable, so it comes back as it was when re-enabled.
      isAvailable: this.serviceState === 'stopped' ? item.isAvailable : this.serviceState === 'active',
      // null = leave unchanged; only sent when the admin actually switched it.
      billingModel: this.billing.billingModel !== item.billingModel ? this.billing.billingModel : null,
      ...billingRequestFields(this.billing),
    }));
  }

  /** Translation key of the warning to confirm before saving, or null when the type didn't change. */
  private get billingChangeWarningKey(): string | null {
    const from = this.savedBillingModel;
    const to = this.billing.billingModel;
    if (from === to) return null;
    // BUG-4352: switching to Paid changes no data, but it's still asked about — current subscribers
    // stay free on their own snapshot, and no new subscription is accepted until a price is added.
    if (to === 'Paid') return 'd3.subscriptions.serviceSettings.billingChange.toPaid';
    return from === 'Paid'
      ? 'd3.subscriptions.serviceSettings.billingChange.toFree'
      : 'd3.subscriptions.serviceSettings.billingChange.other';
  }

  /**
   * POST /pricing and /period-options check the style saved on the service, not the form's.
   * So adding a price first saves the billing part (PUT /catalog, after the usual type-change
   * confirmation) when the form differs, then runs `proceed` — one click instead of two.
   */
  private ensureBillingSaved(proceed: () => void): void {
    if (this.saving || this.confirmingState || !this.catalogItem) return;
    if (!this.pricingNeedsSave) {
      proceed();
      return;
    }
    const billingError = this.billingError;
    if (billingError) {
      this.toastr.error(this.translate.instant(billingError));
      return;
    }
    // catalogRequest() also sends a picked state, so it's confirmed here too, not only on Save (BUG-4345).
    this.confirmCatalogChanges(() => {
      const catalog$ = this.catalogRequest() as Observable<SubscriptionCatalogItem> | null;
      if (!catalog$) {
        proceed();
        return;
      }
      this.saving = true;
      const savedId = this.catalogItem?.id;
      catalog$.subscribe({
        next: updated => {
          this.saving = false;
          const item = this.catalogItem;
          // The route may have switched to another service while this was in flight.
          if (!item || item.id !== savedId) return;
          if (updated) {
            // The PUT answer has no feature list; keep the loaded one. Its rowVersion is the new one
            // the next save must send (BUG-3697) — never the pre-save value, which would now be refused.
            this.catalogItem = { ...item, ...updated, features: item.features, rowVersion: updated.rowVersion ?? null };
            this.serviceState = this.originalState = this.stateOf(this.catalogItem);
            this.billing = this.billingOf(this.catalogItem);
          }
          proceed();
        },
        error: err => {
          this.saving = false;
          this.toastr.error(resolveSubscriptionError(err, this.translate));
          // Someone else saved the service since it loaded: reload it (and its rowVersion) before another try.
          if (isCatalogConflict(err) && this.catalogItem?.id === savedId) this.load();
        },
      });
    });
  }

  /**
   * The one gate before anything that runs catalogRequest(): the state change first, then the
   * billing-model switch. Each asks only when its own part changed, so other saves go straight through.
   */
  private confirmCatalogChanges(proceed: () => void): void {
    this.confirmStateChange(() => this.confirmBillingChange(proceed));
  }

  /**
   * BUG-4345: stopping or suspending a service changes it for every merchant — ask first, with the
   * service name and its active subscriber count. Going back to a lighter state isn't asked about.
   */
  private confirmStateChange(proceed: () => void): void {
    const item = this.catalogItem;
    const target = this.serviceState;
    if (!item || !stateChangeNeedsConfirm(this.originalState, target)) {
      proceed();
      return;
    }
    this.confirmingState = true;
    // Added to serviceRequests: a switch to another service drops it (and closes the dialog).
    this.serviceRequests.add(confirmServiceStateChange(
      { dialog: this.dialog, subscriptions: this.subscriptionsService, translate: this.translate },
      item,
      target,
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(confirmed => {
      this.confirmingState = false;
      // Same service and the same choice as when asked — otherwise the answer no longer applies.
      if (confirmed && this.catalogItem?.id === item.id && this.serviceState === target) proceed();
    }));
  }

  /** Asks before a billing-model switch (it closes or reopens pricing), then runs `proceed`. */
  private confirmBillingChange(proceed: () => void): void {
    const warningKey = this.billingChangeWarningKey;
    if (!warningKey) {
      proceed();
      return;
    }
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.subscriptions.serviceSettings.billingChange.title',
        message: warningKey,
        confirmLabel: 'd3.subscriptions.serviceSettings.billingChange.confirm',
        icon: 'alert-triangle',
        tone: 'warning',
      } as OfferConfirmDialogData,
    }).afterClosed().subscribe(confirmed => {
      if (confirmed) proceed();
    });
  }

  saveSettings(): void {
    if (!this.canSaveSettings || this.saving || this.confirmingState || !this.catalogItem) return;
    const billingError = this.billingError;
    if (billingError) {
      this.toastr.error(this.translate.instant(billingError));
      return;
    }
    if (this.packInvalid) {
      this.toastr.error(this.translate.instant('d3.subscriptions.serviceSettings.errors.invalidPrice'));
      return;
    }
    if (!this.hasUnsavedDraft) {
      this.confirmCatalogChanges(() => this.runSave());
      return;
    }
    // The draft isn't part of this save — ask before it's lost, and stay on the page if kept.
    const savedId = this.catalogItem.id;
    this.confirmDraftDiscard(
      'd3.subscriptions.serviceSettings.unsavedDraft.message',
      'd3.subscriptions.serviceSettings.unsavedDraft.confirm',
    ).then(discard => {
      if (!discard || this.catalogItem?.id !== savedId) return;
      this.discardDrafts();
      this.confirmCatalogChanges(() => this.runSave());
    });
  }

  private runSave(): void {
    const catalog$ = this.catalogRequest();
    const pack$ = this.packPricingRequest();
    if (!catalog$ && !pack$) {
      // Nothing to send: say so rather than leaving as if something was saved.
      this.toastr.info(this.translate.instant('d3.subscriptions.serviceSettings.noChanges'));
      return;
    }

    this.saving = true;
    // The catalog goes first: a service switched to paid only accepts a price once it is.
    (catalog$ ?? of(null)).subscribe({
      next: () => {
        if (!pack$) {
          this.finishSave(null, false);
          return;
        }
        pack$.pipe(catchError(err => of({ __error: err }))).subscribe(result => {
          const failed = (result as { __error?: unknown })?.__error;
          this.finishSave(failed ?? null, !!catalog$);
        });
      },
      error: err => this.finishSave(err, false),
    });
  }

  /** `partial` = something may already be saved, so the form reloads instead of keeping stale values. */
  private finishSave(error: unknown, partial: boolean): void {
    this.saving = false;
    if (error) {
      this.toastr.error(resolveSubscriptionError(error, this.translate));
      // A 409 on the catalog PUT means someone else saved the service first (stale rowVersion, BUG-3697):
      // nothing was written, and the page must reload before the admin can save again.
      if (partial || isCatalogConflict(error)) this.load();
      return;
    }
    this.toastr.success(this.translate.instant('d3.subscriptions.serviceSettings.saved'));
    // The form still differs from the catalog copy loaded before the save; nothing is lost.
    this.leavingAfterSave = true;
    this.goBack();
  }
}
