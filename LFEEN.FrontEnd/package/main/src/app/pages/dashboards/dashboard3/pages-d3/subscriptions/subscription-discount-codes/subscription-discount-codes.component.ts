import { ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, NgZone, OnInit, QueryList, ViewChildren, afterNextRender, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription, catchError, filter, forkJoin, map, of } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';
import { ActivatedRoute, Router } from '@angular/router';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatApiDateLocal } from 'src/app/utils/date-format.util';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { LoginService } from '../../../services/login/login.service';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { OfferConfirmDialogComponent, OfferConfirmDialogData } from '../../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import { DiscountCodeState, SubscriptionCatalogItem, SubscriptionDiscountCode, SubscriptionPeriodOption } from '../interfaces/subscription.model';
import { isStaleSubscriptionError, resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { discountCodeState, isPercentageDiscount } from './discount-code.util';
import { CreateDiscountCodeDialogComponent, CreateDiscountCodeDialogData } from './create-discount-code-dialog/create-discount-code-dialog.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { CopyService } from '../../../services/copy.service';
import { captureDialogTrigger, refocusTriggerOr } from 'src/app/utils/dialog-trigger-focus.util';
import { normalizeSearchText } from 'src/app/pages/dashboards/dashboard3/utils/search-text.util';

interface DiscountCodeRow {
  code: SubscriptionDiscountCode;
  serviceName: string | null;
  isPercentage: boolean;
  state: DiscountCodeState;
  /** 0–100, only when maxRedemptions is set. */
  usagePercent: number | null;
}

@Component({
  selector: 'app-subscription-discount-codes',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './subscription-discount-codes.component.html',
  styleUrls: ['./subscription-discount-codes.component.scss', './subscription-discount-codes-layout.scss']
})
export class SubscriptionDiscountCodesComponent implements OnInit {
  private readonly copier = inject(CopyService);
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private service = inject(SubscriptionsService);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private cdr = inject(ChangeDetectorRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private core = inject(CoreService);
  /** The list load in flight — a newer one (language switch, retry, after a change) replaces it. */
  private loadRequest?: Subscription;

  /** Where focus goes when the row that opened the delete dialog is gone or still locked (BUG-4014). */
  private listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  /** Set by a delete that reloads the list: refocus once that reload has rendered (undefined = nothing pending). */
  private focusAfterLoad?: HTMLElement | null;

  loading = true;
  loadError = false;
  rows: DiscountCodeRow[] = [];
  togglingId: number | null = null;
  deletingId: number | null = null;

  private catalog: SubscriptionCatalogItem[] = [];
  /** null when the list couldn't be loaded — the create dialog then leaves the fixed-amount cap to the server. */
  private periodOptions: SubscriptionPeriodOption[] | null = null;

  /** The code opened from the header search (TAS-2999) — its row is highlighted. */
  focusedId: number | null = null;
  /** ?id= read before the list arrived; applied once it loads. */
  private pendingFocusId: string | null = null;

  ngOnInit(): void {
    this.load();

    // A code's serviceName comes back per Accept-Language — refetch on a language switch (BUG-4155).
    languageSwitches(this.translate, this.core.getLanguage())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());

    // ?id=<codeId> narrows the list to that code and highlights it; dropped once read.
    this.route.queryParamMap
      .pipe(
        map(p => p.get('id')?.trim() || ''),
        filter(id => !!id),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(id => {
        this.pendingFocusId = id;
        this.router.navigate([], { relativeTo: this.route, queryParams: { id: null }, queryParamsHandling: 'merge', replaceUrl: true });
        if (!this.loading) this.applyFocus();
      });
  }

  private applyFocus(): void {
    const id = this.pendingFocusId;
    if (!id) return;
    this.pendingFocusId = null;
    const row = this.rows.find(r => String(r.code.id) === id);
    if (!row) {
      this.toastr.error(this.translate.instant('d3.globalSearch.itemNotFound'));
      return;
    }
    this.search = row.code.code;
    this.focusedId = row.code.id;
    this.setStateFilter('all');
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

  get currencyIconEn(): boolean {
    return this.currentLang === 'en';
  }

  get canManage(): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === 'subscriptions.managediscounts');
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  fmtAmount(value: number): string {
    return value.toLocaleString(appLocale(this.currentLang), { maximumFractionDigits: 2 });
  }

  formatDate(iso: string | null): string | null {
    return formatApiDateLocal(iso, this.currentLang);
  }

  /** Fee names joined by the localized separator ("، " / ", "); a method so it follows language switches live. */
  appliesToLabel(code: SubscriptionDiscountCode): string {
    const parts: string[] = [];
    if (code.appliesToSubscriptionFee) parts.push(this.translate.instant('d3.discountCodes.subscriptionFee'));
    if (code.appliesToSetupFee) parts.push(this.translate.instant('d3.discountCodes.setupFee'));
    if (!parts.length) return '-';
    return parts.join(`${this.translate.instant('d3.discountCodes.separator')} `);
  }

  load(): void {
    this.loading = true;
    this.loadError = false;
    this.loadRequest?.unsubscribe();
    this.loadRequest = forkJoin({
      codes: this.service.getDiscountCodes(),
      // Only used for service names in the create dialog and as a fallback label.
      catalog: this.service.getCatalog().pipe(catchError(() => of([] as SubscriptionCatalogItem[]))),
      // Prices bound the largest fixed-amount discount a new code may give.
      periodOptions: this.service.getPeriodOptions().pipe(catchError(() => of(null))),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ codes, catalog, periodOptions }) => {
        this.catalog = catalog;
        this.periodOptions = periodOptions;
        this.rows = codes.map(c => this.toRow(c));
        this.loading = false;
        this.applyFocus();
        this.settleDeleteFocus();
      },
      error: err => {
        this.rows = [];
        this.loading = false;
        this.loadError = true;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
        this.settleDeleteFocus();
      },
    });
  }

  copyCode(row: DiscountCodeRow): void {
    if (!this.copier.copy(row.code.code, { successKey: 'd3.discountCodes.copied' })) return;
    // The copy icon turns into a check for a moment.
    this.copiedId = row.code.id;
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => (this.copiedId = null), 1400);
  }

  // ── Layout helpers (display only) ──

  copiedId: number | null = null;
  private copiedTimer?: ReturnType<typeof setTimeout>;

  readonly stateOrder: DiscountCodeState[] = ['active', 'scheduled', 'exhausted', 'expired', 'disabled'];
  stateFilter: DiscountCodeState | 'all' = 'all';
  search = '';

  get visibleRows(): DiscountCodeRow[] {
    const q = normalizeSearchText(this.search); // «SAVE٢٠» finds «SAVE20» (BUG-3888)
    return this.rows.filter(r => (this.stateFilter === 'all' || r.state === this.stateFilter) && (!q || normalizeSearchText(r.code.code).includes(q)));
  }

  stateCount(state: DiscountCodeState | 'all'): number {
    return state === 'all' ? this.rows.length : this.rows.filter(r => r.state === state).length;
  }

  get totalRedemptions(): number {
    return this.rows.reduce((n, r) => n + (r.code.redemptionCount ?? 0), 0);
  }

  setStateFilter(state: DiscountCodeState | 'all'): void {
    this.stateFilter = state;
    this.thumbReady = true;
    setTimeout(() => this.moveThumb());
  }

  /** Expired / disabled rows are dimmed. */
  isDim(row: DiscountCodeRow): boolean {
    return row.state === 'expired' || row.state === 'disabled';
  }

  /** Circumference of the usage ring (r = 15). */
  readonly ringLength = 2 * Math.PI * 15;

  // Sliding state thumb (same pattern as the other redesigned pages)
  private readonly zone = inject(NgZone);
  @ViewChildren('tabBtn') private tabBtns?: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  thumbReady = false;
  private tabsObserver?: ResizeObserver;

  private readonly thumbInit = afterNextRender(() => {
    this.tabBtns?.changes.subscribe(() => { this.observeTabs(); this.moveThumb(); });
    this.observeTabs();
    this.moveThumb();
    this.destroyRef.onDestroy(() => { this.tabsObserver?.disconnect(); clearTimeout(this.copiedTimer); });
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
    const btn = this.tabBtns?.find(b => b.nativeElement.dataset['tab'] === this.stateFilter)?.nativeElement;
    if (!btn) return;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
  }

  openCreate(): void {
    if (!this.canManage) return;
    const ref = this.dialog.open(CreateDiscountCodeDialogComponent, {
      width: '520px',
      maxWidth: '94vw',
      panelClass: 'create-discount-code-panel',
      ariaLabelledBy: 'dc-create-title',
      data: { services: this.catalog, periodOptions: this.periodOptions } as CreateDiscountCodeDialogData,
    });
    ref.afterClosed().subscribe((created?: SubscriptionDiscountCode) => {
      if (created) this.rows = [this.toRow(created), ...this.rows];
    });
  }

  toggleActive(row: DiscountCodeRow): void {
    if (!this.canManage || this.togglingId !== null) return;
    const activating = !row.code.isActive;

    if (activating) {
      this.applyToggle(row, true);
      return;
    }

    const ref = this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.discountCodes.confirmDeactivate.title',
        message: 'd3.discountCodes.confirmDeactivate.message',
        confirmLabel: 'd3.discountCodes.confirmDeactivate.action',
        icon: 'player-pause',
        tone: 'warning',
      } as OfferConfirmDialogData,
    });
    ref.afterClosed().subscribe(confirmed => {
      if (confirmed) this.applyToggle(row, false);
    });
  }

  private applyToggle(row: DiscountCodeRow, active: boolean): void {
    this.togglingId = row.code.id;
    this.service.setDiscountCodeActive(row.code.id, active).subscribe({
      next: updated => {
        this.togglingId = null;
        const idx = this.rows.findIndex(r => r.code.id === row.code.id);
        if (idx >= 0) this.rows[idx] = this.toRow(updated);
      },
      error: err => {
        this.togglingId = null;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
        if (isStaleSubscriptionError(err)) this.load();
      },
    });
  }

  /** A code can be deleted only while nobody has used it yet. */
  canDelete(row: DiscountCodeRow): boolean {
    return this.canManage && row.code.redemptionCount === 0;
  }

  deleteCode(row: DiscountCodeRow): void {
    if (!this.canDelete(row) || this.deletingId !== null) return;

    const trigger = captureDialogTrigger();
    const ref = this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      // Every delete button is disabled while the request runs, so focus is put back by hand (BUG-4014).
      restoreFocus: false,
      data: {
        title: 'd3.discountCodes.confirmDelete.title',
        message: 'd3.discountCodes.confirmDelete.message',
        confirmLabel: 'd3.discountCodes.confirmDelete.action',
        icon: 'trash',
        tone: 'danger',
      } as OfferConfirmDialogData,
    });
    ref.afterClosed().subscribe(confirmed => {
      if (confirmed) this.applyDelete(row, trigger);
      else this.restoreDeleteFocus(trigger); // Esc / cancel: back on the row's delete button
    });
  }

  private applyDelete(row: DiscountCodeRow, trigger: HTMLElement | null): void {
    this.deletingId = row.code.id;
    // The row's delete button locks now, so focus would fall to <body> — park it on the heading meanwhile.
    this.restoreDeleteFocus(trigger);
    this.service.deleteDiscountCode(row.code.id).subscribe({
      next: () => {
        // Picked before the row goes, while it can still be found among the visible rows.
        const next = this.neighbourActionAfterDelete(row);
        this.deletingId = null;
        this.rows = this.rows.filter(r => r.code.id !== row.code.id);
        this.toastr.success(this.translate.instant('d3.discountCodes.deleted'));
        this.restoreDeleteFocus(next);
      },
      error: err => {
        this.deletingId = null;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
        // Already redeemed means our usage count is out of date, so refresh it too.
        if (isStaleSubscriptionError(err) || err?.error?.errorCode === 'SUBSCRIPTION_DISCOUNT_CODE_ALREADY_REDEEMED') this.load();
        this.restoreDeleteFocus(trigger);
      },
    });
  }

  /**
   * BUG-4014: focus goes to `target` (the row's delete button, or the next row's action after a
   * delete), or to the list heading when that is gone or locked. If a reload started, it is checked
   * again once the new rows have rendered.
   */
  private restoreDeleteFocus(target: HTMLElement | null): void {
    refocusTriggerOr(target, this.cdr, this.listHeading()?.nativeElement);
    if (this.loading) this.focusAfterLoad = target;
  }

  private settleDeleteFocus(): void {
    if (this.focusAfterLoad === undefined) return;
    const target = this.focusAfterLoad;
    this.focusAfterLoad = undefined;
    refocusTriggerOr(target, this.cdr, this.listHeading()?.nativeElement);
  }

  /** The delete button (or else the switch) of the visible row after the deleted one, or before it when it was last. */
  private neighbourActionAfterDelete(row: DiscountCodeRow): HTMLElement | null {
    const visible = this.visibleRows;
    const i = visible.findIndex(r => r.code.id === row.code.id);
    if (i < 0) return null;
    const neighbour = visible[i + 1] ?? visible[i - 1];
    if (!neighbour) return null;
    const tr = this.host.nativeElement.querySelector<HTMLElement>(`tr[data-code-id="${neighbour.code.id}"]`);
    return tr?.querySelector<HTMLElement>('[data-row-action="delete"]')
      ?? tr?.querySelector<HTMLElement>('[data-row-action="toggle"]')
      ?? null;
  }

  private toRow(code: SubscriptionDiscountCode): DiscountCodeRow {
    const catalogItem = code.subscriptionServiceId != null ? this.catalog.find(c => c.id === code.subscriptionServiceId) : undefined;
    const catalogName = catalogItem ? (this.currentLang === 'en' ? catalogItem.nameEn : catalogItem.nameAr) : null;
    const max = code.maxRedemptions;
    return {
      code,
      serviceName: code.subscriptionServiceId == null ? null : (code.serviceName || catalogName || '-'),
      isPercentage: isPercentageDiscount(code.discountType),
      state: discountCodeState(code),
      usagePercent: max ? Math.min(100, Math.round((code.redemptionCount / max) * 100)) : null,
    };
  }
}
