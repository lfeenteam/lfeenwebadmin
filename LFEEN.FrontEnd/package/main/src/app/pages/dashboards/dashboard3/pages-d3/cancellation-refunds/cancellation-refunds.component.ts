import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, computed, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription, timer } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatApiDateLocal, parseApiUtc } from 'src/app/utils/date-format.util';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { formatSarAmount } from 'src/app/utils/locale-format.util';
import { captureDialogTrigger, refocusDialogTrigger, refocusTriggerOr } from 'src/app/utils/dialog-trigger-focus.util';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { LoginService } from '../../services/login/login.service';
import { transportErrorMessage } from '../../utils/transport-error.util';
import {
  CANCELLATION_REFUND_PERMISSIONS, CancellationRefund, hasCancellationRefundPermission, hasRefundDue, isRetryable, refundDue,
} from './cancellation-refund.model';
import { CancellationRefundsService } from './cancellation-refunds.service';
import {
  CancellationResolveDialogComponent, CancellationResolveDialogData, CancellationResolveResult,
} from './cancellation-resolve-dialog/cancellation-resolve-dialog.component';
import {
  RefundRetryDialogComponent, RefundRetryDialogData,
} from '../ban-refunds/refund-retry-dialog/refund-retry-dialog.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';

const PAGE_SIZE = 20;
// The backend picks a re-queued job up within ~30s, so check back a little after that.
const RETRY_REFRESH_DELAY_MS = 40000;

// errorCode → translation key; both mean the row changed underneath us, so reload.
const ERROR_KEYS: Record<string, string> = {
  REFUND_NOT_IN_MANUAL_REVIEW: 'd3.cancellationRefunds.errors.notInManualReview',
  NOT_FOUND:                   'd3.cancellationRefunds.errors.notFound',
};

// failureReasonCode → translation key; fallback for when the backend sends no localized failureReason.
const FAILURE_REASON_KEYS: Record<string, string> = {
  MANUAL_REFUND_REQUIRED: 'd3.cancellationRefunds.failureReasons.manualRefundRequired',
  GATEWAY_ERROR:          'd3.cancellationRefunds.failureReasons.gatewayError',
  MAX_ATTEMPTS_REACHED:   'd3.cancellationRefunds.failureReasons.maxAttemptsReached',
  REQUIRES_MANUAL_REVIEW: 'd3.cancellationRefunds.failureReasons.requiresManualReview',
  UNKNOWN:                'd3.cancellationRefunds.failureReasons.unknown',
};

/** Guest-cancellation refunds stuck in ManualReview, with a per-row "Retry". */
@Component({
  selector: 'app-cancellation-refunds',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, MatTooltipModule, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe],
  templateUrl: './cancellation-refunds.component.html',
  styleUrls: ['./cancellation-refunds.component.scss', './cancellation-refunds-layout.scss']
})
export class CancellationRefundsComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(CancellationRefundsService);
  private login = inject(LoginService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private cdr = inject(ChangeDetectorRef);

  readonly canManage = computed(() =>
    hasCancellationRefundPermission(this.login, CANCELLATION_REFUND_PERMISSIONS.manage));

  /** Retry can't fix MANUAL_REFUND_REQUIRED & co. — those only close with "mark resolved". */
  readonly isRetryable = isRetryable;
  /** refundDueAmount arrived (it's missing until the backend is deployed). */
  readonly hasRefundDue = hasRefundDue;

  rows: CancellationRefund[] = [];
  currentPage = 1;
  totalCount = 0;
  loading = false;
  loadError = false;
  /** Row ids with a retry request in flight. */
  busyIds = new Set<number>();
  /** Rows re-queued in this session, waiting for the backend to pick them up. */
  queuedIds = new Set<number>();
  /** Rows whose technical details are expanded. */
  expandedErrorIds = new Set<number>();

  private loadSub?: Subscription;
  private refreshSub?: Subscription;

  /** Where focus goes when the row that opened a dialog is gone or still locked (BUG-3882). */
  private listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  /** Set by an action that reloads the list: refocus once that reload has rendered (undefined = nothing pending). */
  private focusAfterLoad?: HTMLElement | null;

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount / PAGE_SIZE));
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }
  /**
   * `?bookingNumber=` — opened from a settlement held by this refund (BUG-2205): its row is
   * highlighted and scrolled to. The list has no server-side search, so it's matched on the page.
   */
  focusBooking: string | null = null;
  private focusScrolled = false;

  isFocused(row: CancellationRefund): boolean {
    return !!this.focusBooking && (row.bookingNumber ?? '').trim().toLowerCase() === this.focusBooking.toLowerCase();
  }

  get focusFound(): boolean {
    return this.rows.some(r => this.isFocused(r));
  }

  clearFocus(): void {
    this.focusBooking = null;
    this.router.navigate([], { relativeTo: this.route, queryParams: { bookingNumber: null, status: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private scrollToFocused(): void {
    if (this.focusScrolled || !this.focusFound) return;
    this.focusScrolled = true;
    setTimeout(() => document.querySelector('.cr-row.is-focused')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }

  ngOnInit(): void {
    this.focusBooking = this.route.snapshot.queryParamMap.get('bookingNumber')?.trim() || null;
    this.load();
    // The header search (TAS-2999) can open another refund while this page is showing —
    // only the query param changes then, so follow it.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const next = params.get('bookingNumber')?.trim() || null;
        if (!next || next === this.focusBooking) return;
        this.focusBooking = next;
        this.focusScrolled = false;
        this.scrollToFocused();
      });
    // Error messages come back localized (Accept-Language), so refetch on language change.
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.load();
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.loadSub = this.service.getList(this.currentPage, PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.rows = res.items;
          this.totalCount = res.totalCount;
          this.loading = false;
          // A queued row that is back here with attempts > 0 failed again; one that's gone was picked up.
          const back = new Set(res.items.filter(r => r.attempts > 0).map(r => r.id));
          for (const id of [...this.queuedIds]) {
            if (back.has(id) || !res.items.some(r => r.id === id)) this.queuedIds.delete(id);
          }
          // The last row of a page can disappear after a retry.
          if (this.currentPage > this.totalPages) this.changePage(this.totalPages);
          this.scrollToFocused();
          this.settleActionFocus();
        },
        error: () => {
          this.rows = [];
          this.loading = false;
          this.loadError = true;
          this.settleActionFocus();
        },
      });
  }

  /** Re-sends the refund to the gateway, so it asks first. The row stays locked until the dialog closes. */
  retry(row: CancellationRefund): void {
    if (this.busyIds.has(row.id) || this.queuedIds.has(row.id)) return;
    const trigger = captureDialogTrigger();
    this.busyIds.add(row.id);
    this.dialog
      .open<RefundRetryDialogComponent, RefundRetryDialogData, true | undefined>(RefundRetryDialogComponent, {
        width: '480px',
        maxWidth: '95vw',
        ariaLabelledBy: 'refund-retry-title',
        // The row's buttons stay disabled until afterClosed, so focus is put back there by hand.
        restoreFocus: false,
        data: {
          bookingNumber: row.bookingNumber,
          guestName: row.guestName,
          amount: `${this.fmtAmountValue(row)} ${this.currencyLabel(row)}`.trim(),
        },
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(confirmed => {
        if (confirmed) {
          // The row stays locked while sending — park focus on the heading meanwhile (BUG-3882).
          this.restoreActionFocus(trigger);
          this.sendRetry(row, trigger);
          return;
        }
        this.busyIds.delete(row.id);
        refocusDialogTrigger(trigger, this.cdr);
      });
  }

  /** One request per confirmation; never retried automatically (a second send just gets REFUND_NOT_IN_MANUAL_REVIEW). */
  private sendRetry(row: CancellationRefund, trigger: HTMLElement | null): void {
    this.service.retry(row.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: updated => {
        // Mark it queued before freeing it, so the buttons never come back in between.
        this.queuedIds.add(row.id);
        this.busyIds.delete(row.id);
        this.rows = this.rows.map(r => (r.id === updated.id ? { ...r, ...updated } : r));
        this.toastr.info(this.translate.instant('d3.cancellationRefunds.toast.retryQueued'));
        this.scheduleRefresh();
        // A queued row has no buttons any more, so this lands on the heading.
        this.restoreActionFocus(trigger);
      },
      error: err => {
        this.busyIds.delete(row.id);
        this.handleError(err);
        this.restoreActionFocus(trigger);
      },
    });
  }

  resolve(row: CancellationRefund): void {
    if (this.busyIds.has(row.id) || this.queuedIds.has(row.id)) return;
    const trigger = captureDialogTrigger();
    this.busyIds.add(row.id);
    this.dialog
      .open<CancellationResolveDialogComponent, CancellationResolveDialogData, CancellationResolveResult | undefined>(
        CancellationResolveDialogComponent, {
          width: '480px',
          maxWidth: '95vw',
          ariaLabelledBy: 'cancellation-resolve-title',
          // The dialog owns the request and handles Esc/backdrop itself (never mid-request, asks if edited).
          disableClose: true,
          restoreFocus: false,
          data: { row, currencyLabel: this.currencyLabel(row) },
        })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        this.busyIds.delete(row.id);
        if (!result) {
          refocusDialogTrigger(trigger, this.cdr);
          return;
        }
        if (result.kind === 'stale') {
          this.toastr.error(result.message);
        } else {
          this.toastr.success(this.translate.instant('d3.cancellationRefunds.toast.resolved'));
        }
        // Either way the row has left ManualReview.
        this.load();
        this.restoreActionFocus(trigger);
      });
  }

  /**
   * BUG-3882: after a confirmed action focus goes back to the row's button, or to the list heading
   * when that row is locked or gone. If the action started a reload, it is checked again once the
   * new rows have rendered (the row may disappear then).
   */
  private restoreActionFocus(trigger: HTMLElement | null): void {
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
    if (this.loading) this.focusAfterLoad = trigger;
  }

  private settleActionFocus(): void {
    // Not yet when this load chained another one (an emptied last page).
    if (this.focusAfterLoad === undefined || this.loading) return;
    const trigger = this.focusAfterLoad;
    this.focusAfterLoad = undefined;
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
  }

  /** One pending refresh covers every retry clicked before it fires. */
  private scheduleRefresh(): void {
    this.refreshSub?.unsubscribe();
    this.refreshSub = timer(RETRY_REFRESH_DELAY_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
  }

  private handleError(err: HttpErrorResponse): void {
    const key = ERROR_KEYS[err?.error?.errorCode ?? ''];
    if (key) {
      this.toastr.error(err?.error?.message?.trim() || this.translate.instant(key));
      this.load();
      return;
    }
    const message: string | undefined = err?.error?.errors?.[0]?.message ?? err?.error?.message;
    if (err?.status === 400 && message?.trim()) {
      this.toastr.error(message);
      return;
    }
    const transport = transportErrorMessage(err, this.translate);
    if (transport) {
      this.toastr.error(transport);
      return;
    }
    const fallback = err?.status === 403
      ? 'd3.cancellationRefunds.errors.forbidden'
      : err?.status === 0 || err?.status >= 500
        ? 'd3.cancellationRefunds.errors.network'
        : 'd3.toast.errorOp';
    this.toastr.error(this.translate.instant(fallback));
  }

  toggleError(id: number): void {
    if (this.expandedErrorIds.has(id)) this.expandedErrorIds.delete(id);
    else this.expandedErrorIds.add(id);
  }

  /** "Lamira Villas" — falls back to "Building #4" when the name is missing. */
  propertyLabel(row: CancellationRefund): string | null {
    if (row.propertyName?.trim()) return row.propertyName;
    return row.propertyId ? this.translate.instant('d3.cancellationRefunds.table.property', { id: row.propertyId }) : null;
  }

  /** "Unit 7" — falls back to "Unit #42" when the number is missing. */
  unitLabel(row: CancellationRefund): string | null {
    if (row.unitNumber?.trim()) return this.translate.instant('d3.cancellationRefunds.table.unitNumber', { number: row.unitNumber });
    return row.unitId ? this.translate.instant('d3.cancellationRefunds.table.unit', { id: row.unitId }) : null;
  }

  /** Readable failure reason: the backend's localized text, else ours by code, else nothing. */
  failureLabel(row: CancellationRefund): string | null {
    if (row.failureReason?.trim()) return row.failureReason;
    const code = (row.failureReasonCode ?? '').toUpperCase();
    if (!code) return null;
    return this.translate.instant(FAILURE_REASON_KEYS[code] ?? FAILURE_REASON_KEYS['UNKNOWN']);
  }

  private currencyLabel(row: CancellationRefund): string {
    return this.isSar(row) ? this.translate.instant('d3.cancellationRefunds.currencySar') : (row.currencyCode ?? '');
  }

  fmtDate(iso: string | null): string {
    return formatApiDateLocal(iso, this.translate.currentLang, true) ?? '—';
  }

  fmt(n: number): string {
    return formatLocalizedNumber(n, this.translate.currentLang);
  }

  fmtAmountValue(row: CancellationRefund): string {
    return formatSarAmount(row.amount ?? 0, this.translate.currentLang);
  }

  /** What the guest is owed after the cancellation fee (TAS-3888); only called when it was sent. */
  fmtDueValue(row: CancellationRefund): string {
    return formatSarAmount(row.refundDueAmount ?? 0, this.translate.currentLang);
  }

  /** "محمد علاء الدين" → "مع"; one word → its first letter. */
  initials(name: string | null): string {
    return nameInitials(name, { fallback: '', singleWord: 1 });
  }

  // ── Work queue (display only) ─────────────────────────────

  /** Rows whose details are toggled from their default (closed; open for the one opened from a settlement). */
  private toggledIds = new Set<number>();

  isOpen(row: CancellationRefund): boolean {
    return this.toggledIds.has(row.id) !== this.isFocused(row);
  }

  toggleOpen(row: CancellationRefund): void {
    if (this.toggledIds.has(row.id)) this.toggledIds.delete(row.id);
    else this.toggledIds.add(row.id);
  }

  /** Whole days since the booking was cancelled. */
  ageDays(row: CancellationRefund): number {
    const d = parseApiUtc(row.createdAtUtc);
    return d ? Math.max(0, Math.floor((Date.now() - d.getTime()) / 86_400_000)) : 0;
  }

  get oldestAge(): number {
    return this.rows.reduce((max, r) => Math.max(max, this.ageDays(r)), 0);
  }

  /** Every row on this page is in riyals (so the sum can carry the riyal icon). */
  get pageAllSar(): boolean {
    return this.rows.every(r => this.isSar(r));
  }

  /**
   * What the guests on this page are owed after cancellation fees (the API gives no total amount).
   * A row without refundDueAmount (backend not deployed yet) counts its held amount, as before (TAS-3888).
   * Summed in halalas so 0.1 + 0.2 stays 0.30.
   */
  get pageAmountText(): string {
    const halalas = this.rows.reduce((t, r) => t + Math.round(refundDue(r) * 100), 0);
    return formatSarAmount(halalas / 100, this.translate.currentLang);
  }

  isSar(row: CancellationRefund): boolean {
    return !row.currencyCode || row.currencyCode.toUpperCase() === 'SAR';
  }

  get currencyIconSrc(): string {
    return this.translate.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get currencyIconEn(): boolean {
    return this.translate.currentLang === 'en';
  }
}
