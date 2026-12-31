import { Component, DestroyRef, EventEmitter, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { format } from 'date-fns';
import { ar, enUS } from 'date-fns/locale';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { parseApiUtc } from 'src/app/utils/date-format.util';
import { appLocale } from 'src/app/utils/locale-format.util';
import { MerchantDebt, MerchantDebtLine } from '../interfaces/settlement.model';
import { resolveSettlementError } from '../interfaces/settlement-error.util';
import { DEBT_LINE_KIND_KEY, adjustmentKindKey, paymentMethodKey } from '../interfaces/settlement-labels.util';
import { SettlementsService } from '../services/settlements.service';
import { BookingNumberLinksService } from '../services/booking-number-links.service';
import { groupBookingNumbersOf } from '../interfaces/booking-group.util';
import { normalizeSearchText } from '../../../utils/search-text.util';

interface DebtLineRow {
  /** Label key of the line's kind — "refund after settlement" when the API sends none. */
  kindKey: string;
  description: string;
  bookingNumber: string;
  payoutReference: string;
  /** Label key for a known method; otherwise `method` holds the server value. */
  methodKey: string | null;
  method: string;
  gross: number | null;
  fee: number | null;
  net: number | null;
  date: string;
  /** BUG-4114: a booking-extension payment — the number is the original booking's. */
  isExtension: boolean;
  /** BUG-4114: every booking of a group payment (2+); null = ordinary line. */
  groupBookingNumbers: string[] | null;
}

interface DebtRow {
  accountId: string;
  merchant: string;
  outstandingClawbackNet: number;
  unsettledDuesNet: number;
  balance: number;
  since: string;
  isClaim: boolean;
  lines: DebtLineRow[];
  /** The core doesn't send booking number / payout reference yet — a column with no value on any line is hidden. */
  showBooking: boolean;
  showPayoutRef: boolean;
  /** grid-template-columns for this merchant's lines, matching the visible columns. */
  lineColumns: string;
  searchText: string;
}

const EMPTY = '-';
/** Shown for a merchant the API sends no name for (per the frontend guide). */
const NO_NAME = '—';

const num = (value: unknown): number | null => (typeof value === 'number' ? value : null);
const text = (value: unknown): string => (value == null ? '' : String(value).trim());

/**
 * Merchant settlement debts (BUG-1482) — read-only mirror of GET /api/settlements/debts.
 * Shown as the "Merchant debts" tab of Settlements; `?accountId=` narrows it to one merchant.
 */
@Component({
  selector: 'app-merchant-debts',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './merchant-debts.component.html',
  styleUrls: ['./merchant-debts.component.scss', './merchant-debts-layout.scss']
})
export class MerchantDebtsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private service = inject(SettlementsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private bookingLinks = inject(BookingNumberLinksService);

  /** BUG-4114: group-payment booking number → its booking's details (new tab); no entry = plain text. */
  groupLinks: Record<string, string> = {};

  /** Number of merchants listed, for the tab's count; emitted after each successful load. */
  @Output() readonly loaded = new EventEmitter<number>();

  readonly emptyValue = EMPTY;

  currentLang = this.translate.currentLang || 'ar';
  loading = false;
  loadError: string | null = null;
  searchQuery = '';
  /** Set when opened from a refused execute (MERCHANT_SETTLEMENT_DEBT_OUTSTANDING). */
  accountFilter: string | null = null;

  private rows: DebtRow[] = [];
  private raw: MerchantDebt[] = [];
  visibleRows: DebtRow[] = [];
  readonly expanded = new Set<string>();
  /** "Claims only" filter chip. */
  onlyClaims = false;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.currentLang = event.lang;
        // Dates and kind labels are formatted per language.
        this.rows = this.raw.map(d => this.toRow(d));
        this.applyFilters();
      });
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.accountFilter = params.get('accountId')?.trim() || null;
      if (this.accountFilter) this.expanded.add(this.accountFilter);
      this.applyFilters();
    });
    this.load();
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  /**
   * Name of the filtered merchant, or null when it isn't in the list (debt settled after the
   * notification, or none at all) or has no name — the chip then says "Unknown merchant" (BUG-3708).
   */
  get filteredMerchantName(): string | null {
    const name = this.rows.find(r => r.accountId === this.accountFilter)?.merchant;
    return name && name !== NO_NAME ? name : null;
  }

  /** The API listed at least one merchant — an empty table then means the filters hide them. */
  get hasDebts(): boolean {
    return this.rows.length > 0;
  }

  /** `?accountId=` points to a merchant the debts list doesn't have, while other merchants are listed. */
  get accountNotListed(): boolean {
    return !!this.accountFilter && this.rows.length > 0 && !this.rows.some(r => r.accountId === this.accountFilter);
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.service.debts().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: debts => {
        this.raw = debts;
        this.rows = debts.map(d => this.toRow(d));
        this.loading = false;
        this.applyFilters();
        this.loaded.emit(debts.length);
        this.resolveGroupLinks();
      },
      error: err => {
        this.raw = [];
        this.rows = [];
        this.loading = false;
        this.loadError = resolveSettlementError(err, this.translate);
        this.applyFilters();
      },
    });
  }

  /** BUG-4114: only lines of a group payment ask anything — a list without one sends no request. */
  private resolveGroupLinks(): void {
    const numbers = this.rows.flatMap(r => r.lines.flatMap(l => l.groupBookingNumbers ?? []));
    if (!numbers.length) return;
    this.bookingLinks.resolve(numbers).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(links => {
      this.groupLinks = links;
    });
  }

  onSearchChange(value: string): void {
    this.searchQuery = value;
    this.applyFilters();
  }

  clearAccountFilter(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { accountId: null }, queryParamsHandling: 'merge' });
  }

  /** Clears the search and the "Claims only" chip; the merchant filter keeps its own "Show all". */
  clearFilters(): void {
    this.searchQuery = '';
    this.onlyClaims = false;
    this.applyFilters();
  }

  toggle(row: DebtRow): void {
    if (this.expanded.has(row.accountId)) this.expanded.delete(row.accountId);
    else this.expanded.add(row.accountId);
  }

  fmtAmount(value: number | null | undefined): string {
    if (typeof value !== 'number') return EMPTY;
    return value.toLocaleString(appLocale(this.currentLang), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  private applyFilters(): void {
    const q = normalizeSearchText(this.searchQuery); // «٠٥٠» finds «050» (BUG-3888)
    this.visibleRows = this.rows.filter(r =>
      (!this.accountFilter || r.accountId === this.accountFilter) && (!q || r.searchText.includes(q))
      && (!this.onlyClaims || r.isClaim));
  }

  // ── Layout helpers (display only) ──

  toggleClaims(): void {
    this.onlyClaims = !this.onlyClaims;
    this.applyFilters();
  }

  get hasClaims(): boolean {
    return this.rows.some(r => r.isClaim);
  }

  /** Totals across every merchant in the list (the endpoint returns the whole list at once). */
  get totalOwedByMerchants(): number {
    return this.rows.reduce((sum, r) => sum + r.outstandingClawbackNet, 0);
  }

  get totalOwedToMerchants(): number {
    return this.rows.reduce((sum, r) => sum + r.unsettledDuesNet, 0);
  }

  get totalBalance(): number {
    return this.rows.reduce((sum, r) => sum + r.balance, 0);
  }

  /** Share of the net balance on one side, for the summary scale (0-50% from the middle). */
  get totalBalanceWidth(): number {
    const total = this.totalOwedByMerchants + this.totalOwedToMerchants;
    return total ? Math.min(50, (Math.abs(this.totalBalance) / total) * 50) : 0;
  }

  private get maxAbsBalance(): number {
    return Math.max(0, ...this.rows.map(r => Math.abs(r.balance)));
  }

  /** Row balance bar: half-width at the largest balance in the list. */
  balanceWidth(row: DebtRow): number {
    const max = this.maxAbsBalance;
    return max ? (Math.abs(row.balance) / max) * 50 : 0;
  }

  initials(name: string): string {
    const words = name.replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '—';
    return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  }

  private toRow(d: MerchantDebt): DebtRow {
    // No name → "—", never the account id (it's still searchable by it).
    const merchant = text(d.merchantName) || text(d.tradeName) || NO_NAME;
    const lines = (d.lines ?? []).map(l => this.toLine(l));
    // The booking cell also carries the line's description and group bookings, so it stays when any is present.
    const showBooking = lines.some(l => l.bookingNumber !== EMPTY || !!l.description || !!l.groupBookingNumbers);
    const showPayoutRef = lines.some(l => l.payoutReference !== EMPTY);
    const lineColumns = [showBooking && '1.4fr', showPayoutRef && '1.3fr', '1fr', '0.9fr', '0.9fr', '0.9fr', '1fr']
      .filter(Boolean)
      .join(' ');
    return {
      accountId: d.accountId,
      merchant,
      outstandingClawbackNet: d.outstandingClawbackNet ?? 0,
      unsettledDuesNet: d.unsettledDuesNet ?? 0,
      balance: d.balance ?? 0,
      since: this.fmtDate(d.sinceUtc),
      isClaim: d.isClaim === true,
      lines,
      showBooking,
      showPayoutRef,
      lineColumns,
      searchText: normalizeSearchText(`${merchant} ${d.accountId}`),
    };
  }

  /** Core shape: method / grossAmount / feeAmount / netAmount / refundedAtUtc; older fields are read as fallbacks. */
  private toLine(l: MerchantDebtLine): DebtLineRow {
    const kind = text(l.kind);
    const method = text(l.method);
    return {
      // The core sends no kind: every debt line is a refund after settlement.
      kindKey: kind ? adjustmentKindKey(kind) : DEBT_LINE_KIND_KEY,
      description: text(l.description),
      bookingNumber: text(l.bookingNumber) || EMPTY,
      payoutReference: text(l.payoutReference) || EMPTY,
      methodKey: paymentMethodKey(method),
      method: method || EMPTY,
      gross: num(l.grossAmount),
      fee: num(l.feeAmount),
      net: num(l.netAmount) ?? num(l.amount),
      date: this.fmtDate(text(l.refundedAtUtc) || text(l.occurredAtUtc) || text(l.createdAtUtc) || null),
      isExtension: l.isExtension === true,
      groupBookingNumbers: groupBookingNumbersOf(l.groupBookingNumbers),
    };
  }

  private fmtDate(value: string | null | undefined): string {
    const date = parseApiUtc(value ?? null);
    if (!date) return EMPTY;
    return format(date, 'd MMMM yyyy', { locale: this.currentLang === 'en' ? enUS : ar });
  }
}
