import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subject, Subscription, debounceTime, distinctUntilChanged, map } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { formatApiDateLocal, parseApiUtc } from 'src/app/utils/date-format.util';
import { appLocale } from 'src/app/utils/locale-format.util';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import {
  CHARGEBACK_PAGE_SIZE,
  CHARGEBACK_STATUS_TONE,
  PaymentChargeback,
  PaymentChargebackQuery
} from '../interfaces/payment-chargeback.model';
import { resolveChargebackError } from '../interfaces/chargeback-error.util';
import { paymentMethodKey } from '../interfaces/settlement-labels.util';
import { PaymentChargebacksService } from '../services/payment-chargebacks.service';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../../utils/search-text.util';
import { ChargebackDialogComponent, ChargebackDialogData, ChargebackDialogResult } from './chargeback-dialog/chargeback-dialog.component';
import { LoginService } from '../../../services/login/login.service';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';

type StatusFilter = 'all' | 'Open' | 'Won' | 'Lost';

const EMPTY = '—';
const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'Open', 'Won', 'Lost'];

/**
 * Bank chargebacks (BUG-1485) — the "Bank chargebacks" tab of Settlements.
 * URL: `?cbStatus=` (filter), `?accountId=` (one merchant), `?chargebackId=` (opens its details).
 */
@Component({
  selector: 'app-payment-chargebacks',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe],
  templateUrl: './payment-chargebacks.component.html',
  styleUrl: './payment-chargebacks.component.scss'
})
export class PaymentChargebacksComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private service = inject(PaymentChargebacksService);
  private translate = inject(TranslateService);
  private dialog = inject(MatDialog);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toastr = inject(ToastrService);
  private login = inject(LoginService);

  /**
   * The merchant's page runs pageAccessGuard('accounts'): the merchant name links to it
   * only when that same check passes, or it'd lead to 403 (BUG-4386).
   */
  readonly canOpenMerchant = computed(() =>
    canAccessPage(PAGE_ACCESS.accounts, this.login.permissions(), this.login.sidebar()));

  /** Settlements.Execute — record and resolve. */
  @Input() canExecute = false;
  /** Open chargebacks (all of them, unfiltered), for the tab's count. */
  @Output() readonly openCountChange = new EventEmitter<number>();

  readonly statusFilters = STATUS_FILTERS;
  readonly emptyValue = EMPTY;

  currentLang = this.translate.currentLang || 'ar';
  statusFilter: StatusFilter = 'all';
  accountFilter: string | null = null;
  pageNumber = 1;
  readonly pageSize = CHARGEBACK_PAGE_SIZE;

  items: PaymentChargeback[] = [];
  /** Sent to the API (filtered before paging, so the count and pages follow it). */
  searchQuery = '';
  /** The API rejects a longer search with a 400 (BUG-3872). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  private readonly search$ = new Subject<string>();
  totalCount = 0;
  openCount: number | null = null;
  openAmount: number | null = null;
  loading = false;
  loadErrorKey: string | null = null;
  private request?: Subscription;
  private dialogOpen = false;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });

    // A new term starts again from page 1; load() drops the reply of the previous one.
    this.search$
      .pipe(map(term => term.trim()), debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.pageNumber = 1;
        this.load();
      });
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => this.applyParams(params));
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount / this.pageSize));
  }

  get visiblePages(): (number | string)[] {
    return getVisiblePages(this.pageNumber, this.totalPages);
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  onSearch(value: string): void {
    value = clampSearch(value);
    this.searchQuery = value;
    this.search$.next(value);
  }

  /** Two letters for the merchant avatar. */
  initials(name: string | null | undefined): string {
    const words = (name ?? '').replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return EMPTY;
    return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  }

  /** Recorded through the API key (no admin) → "System". */
  adminName(name: string | null | undefined): string {
    return name?.trim() || this.translate.instant('d3.chargebacks.system');
  }

  fmtDay(value: string | null | undefined): string {
    return formatApiDateLocal(value ?? null, this.currentLang, false) || EMPTY;
  }

  fmtTime(value: string | null | undefined): string {
    const date = parseApiUtc(value ?? null);
    if (!date) return '';
    return date.toLocaleTimeString(appLocale(this.currentLang), { hour: 'numeric', minute: '2-digit' });
  }

  /** Merchant name of the ?accountId= filter, from the loaded rows. */
  get filteredMerchantName(): string {
    return this.items.find(i => i.accountId === this.accountFilter)?.merchantName?.trim() || this.accountFilter || '';
  }

  // ── Data ───────────────────────────────────────────────────

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadErrorKey = null;
    const query: PaymentChargebackQuery = {
      status: this.statusFilter === 'all' ? undefined : this.statusFilter,
      accountId: this.accountFilter ?? undefined,
      search: this.searchQuery.trim() || undefined,
      pageNumber: this.pageNumber,
      pageSize: this.pageSize
    };
    this.request = this.service.list(query).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: page => {
        this.items = page?.items ?? [];
        this.totalCount = page?.totalCount ?? this.items.length;
        this.openCount = page?.openCount ?? null;
        this.openAmount = page?.openAmount ?? null;
        this.loading = false;
        if (this.openCount !== null) this.openCountChange.emit(this.openCount);
        // A page emptied by a resolve / filter change falls back to the last one that has rows.
        if (!this.items.length && this.pageNumber > 1 && this.totalCount > 0) {
          this.pageNumber = this.totalPages;
          this.load();
        }
      },
      error: err => {
        this.items = [];
        this.totalCount = 0;
        this.loading = false;
        this.loadErrorKey = resolveChargebackError(err).key;
      }
    });
  }

  // ── Filters (kept in the URL) ──────────────────────────────

  setStatus(filter: StatusFilter): void {
    if (filter === this.statusFilter) return;
    this.navigate({ cbStatus: filter === 'all' ? null : filter });
  }

  clearAccountFilter(): void {
    this.navigate({ accountId: null });
  }

  goToPage(page: number | string): void {
    if (typeof page !== 'number' || page < 1 || page > this.totalPages || page === this.pageNumber) return;
    this.pageNumber = page;
    this.load();
  }

  private applyParams(params: ParamMap): void {
    const status = params.get('cbStatus') as StatusFilter | null;
    const nextStatus: StatusFilter = status && STATUS_FILTERS.includes(status) ? status : 'all';
    const nextAccount = params.get('accountId')?.trim() || null;
    const changed = nextStatus !== this.statusFilter || nextAccount !== this.accountFilter || !this.request;
    this.statusFilter = nextStatus;
    this.accountFilter = nextAccount;
    if (changed) {
      this.pageNumber = 1;
      this.load();
    }

    const openId = params.get('chargebackId')?.trim();
    if (openId) {
      this.navigate({ chargebackId: null }, true);
      this.openById(openId);
    }
  }

  private navigate(queryParams: Record<string, string | null>, replaceUrl = false): void {
    this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── Dialogs ────────────────────────────────────────────────

  openCreate(): void {
    if (!this.canExecute) return;
    this.openDialog({ mode: 'create', canExecute: this.canExecute });
  }

  openDetails(item: PaymentChargeback, startResolve = false): void {
    this.openDialog({ mode: 'details', chargeback: item, canExecute: this.canExecute, startResolve });
  }

  /** From a payout's chargeback line (?chargebackId=): the row may not be on this page, so fetch it. */
  private openById(id: string): void {
    const row = this.items.find(i => i.id === id);
    if (row) return this.openDetails(row);
    // BUG-4182: the list stays on screen either way, but the admin who followed the link is told why
    // nothing opened — a silent tab reads as a broken "open chargeback" button.
    const notFound = () => this.toastr.error(this.translate.instant('d3.chargebacks.errors.CHARGEBACK_NOT_FOUND'));
    this.service.get(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: cb => { if (cb?.id) this.openDetails(cb); else notFound(); },
      error: err => {
        // This route is known to exist (the list uses the same API), so any 404 — with or without
        // CHARGEBACK_NOT_FOUND — and a 400 for a malformed id both mean the chargeback isn't there.
        const status = (err as { status?: number })?.status;
        if (status === 404 || status === 400) notFound();
        else this.toastr.error(this.translate.instant(resolveChargebackError(err).key));
      }
    });
  }

  private openDialog(data: ChargebackDialogData): void {
    if (this.dialogOpen) return;
    this.dialogOpen = true;
    const ref = this.dialog.open<ChargebackDialogComponent, ChargebackDialogData, ChargebackDialogResult>(ChargebackDialogComponent, {
      width: '640px',
      maxWidth: '94vw',
      maxHeight: '92vh',
      autoFocus: 'first-tabbable',
      data
    });
    ref.afterClosed().subscribe(result => {
      this.dialogOpen = false;
      if (result?.changed) this.load();
      // The payout dialog is opened by the Settlements page from ?settlementId=.
      if (result?.openPayoutId) this.navigate({ settlementId: result.openPayoutId });
    });
  }

  openMerchant(item: PaymentChargeback, event: Event): void {
    event.stopPropagation();
    if (!item.accountId || !this.canOpenMerchant()) return;
    const lang = this.currentLang || 'ar';
    this.router.navigate([lang, 'd3', 'account-management', 'review', item.accountId]);
  }

  // ── Display helpers ────────────────────────────────────────

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  fmtAmount(value: number | null | undefined): string {
    if (typeof value !== 'number') return EMPTY;
    return value.toLocaleString(appLocale(this.currentLang), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  fmtDate(value: string | null | undefined): string {
    return formatApiDateLocal(value ?? null, this.currentLang, true) || EMPTY;
  }

  statusTone(status: string | null | undefined): string {
    return CHARGEBACK_STATUS_TONE[status ?? ''] ?? 'mute';
  }

  statusLabel(status: string | null | undefined): string {
    return this.label('d3.chargebacks.status.', status);
  }

  settlementLabel(state: string | null | undefined): string {
    return this.label('d3.chargebacks.settlementState.', state);
  }

  methodLabel(method: string | null | undefined): string {
    const key = paymentMethodKey(method);
    return key ? this.translate.instant(key) : (method?.trim() || EMPTY);
  }

  private label(prefix: string, value: string | null | undefined): string {
    const v = (value ?? '').trim();
    if (!v) return EMPTY;
    const key = prefix + v;
    const text = this.translate.instant(key);
    return text === key ? v : text;
  }
}
