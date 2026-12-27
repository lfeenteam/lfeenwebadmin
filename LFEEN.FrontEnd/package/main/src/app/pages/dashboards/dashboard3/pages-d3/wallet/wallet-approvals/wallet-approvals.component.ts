import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CrossTabSyncService } from 'src/app/services/cross-tab-sync.service';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription, catchError, finalize, forkJoin, of } from 'rxjs';
import { format } from 'date-fns';
import { ar, enUS } from 'date-fns/locale';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { parseApiUtc } from 'src/app/utils/date-format.util';
import { appLocale } from 'src/app/utils/locale-format.util';
import { captureDialogTrigger, refocusTriggerOr } from 'src/app/utils/dialog-trigger-focus.util';
import { WalletCategory, WalletPendingAdjustment } from '../interfaces/wallet.model';
import { resolveWalletError, walletErrorCode } from '../interfaces/wallet-error.util';
import {
  PendingAttachmentView,
  pendingAttachmentCount,
  pendingAttachments,
  pendingBalance,
  pendingMerchantName,
  shortAccountId,
} from '../interfaces/pending-adjustment.util';
import { WalletService } from '../services/wallet.service';
import {
  WalletDecisionDialogComponent,
  WalletDecisionDialogData,
  WalletDecisionDialogResult,
} from '../components/wallet-decision-dialog/wallet-decision-dialog.component';

interface PendingRow {
  item: WalletPendingAdjustment;
  /** The trade name, or the short account id when the API sent no name. */
  merchantLabel: string;
  /** The short account id shown under the name, so two merchants never look alike (BUG-4132). */
  merchantIdHint: string | null;
  isCredit: boolean;
  amount: number;
  categoryName: string;
  reason: string;
  requestedBy: string | null;
  date: Date | null;
  currentBalance: number | null;
  balanceAfter: number | null;
  insufficientBalance: boolean;
  /** Attachments that can be opened (BUG-4132). */
  attachments: PendingAttachmentView[];
  /** All attachments, openable or not — an older API sends only this count. */
  attachmentCount: number;
}

const EMPTY = '-';

// Maker-checker queue: adjustments above the threshold wait here until a different
// admin approves or rejects them. The server enforces "not your own request".
@Component({
  selector: 'app-wallet-approvals',
  standalone: true,
  imports: [CommonModule, RouterLink, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './wallet-approvals.component.html',
  styleUrl: './wallet-approvals.component.scss'
})
export class WalletApprovalsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private dialog = inject(MatDialog);
  private toastr = inject(ToastrService);
  private service = inject(WalletService);
  private cdr = inject(ChangeDetectorRef);
  private crossTab = inject(CrossTabSyncService);

  /** Where focus goes when the row that opened the dialog is gone or still locked (BUG-3882). */
  private listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  /** Set by a decision that reloads the list: refocus once that reload has rendered (undefined = nothing pending). */
  private focusAfterLoad?: HTMLElement | null;
  /** The decision request isn't cancelled on leave (its toast still shows), so focus work must check this. */
  private destroyed = false;

  currentLang = this.translate.currentLang || 'ar';
  loading = false;
  loadError = false;
  forbidden = false;
  rows: PendingRow[] = [];
  /** Names for the raw `category` value the pending list sends. */
  private categories: WalletCategory[] = [];
  /** Request ids with an approve/reject in flight — their buttons are disabled. */
  busy = new Set<string>();

  readonly emptyValue = EMPTY;
  private loadRequest?: Subscription;

  constructor() {
    this.destroyRef.onDestroy(() => { this.destroyed = true; });
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.currentLang = event.lang;
        try {
          this.rows = this.rows.map(r => this.toRow(r.item));
        } catch {
          // Keep the rows as they are rather than break the page on a language switch.
        }
      });
  }

  ngOnInit(): void {
    this.load();
    // TAS-3308: an adjustment approved/rejected/added in another tab — reload the queue.
    // While a decision of this tab is still running, ask instead (it reloads by itself when done).
    this.crossTab.watch({
      entities: ['wallet'],
      reload: () => this.load(),
      hasUnsavedChanges: () => this.busy.size > 0,
      destroyRef: this.destroyRef,
    });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get isTextCurrency(): boolean {
    return this.currentLang === 'en';
  }

  load(): void {
    this.loadRequest?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.forbidden = false;
    // Category names are only labels: if /categories fails, the raw value is shown.
    const categories$ = this.service.getCategories().pipe(catchError(() => of([] as WalletCategory[])));
    this.loadRequest = forkJoin({ list: this.service.getPendingAdjustments(), categories: categories$ })
      // Whatever happens below (a payload of an unexpected shape included), the spinner ends.
      .pipe(finalize(() => { this.loading = false; }))
      .subscribe({
        next: ({ list, categories }) => {
          this.categories = categories ?? [];
          try {
            this.rows = list.map(i => this.toRow(i));
          } catch {
            this.rows = [];
            this.loadError = true;
          }
          this.loading = false;
          this.settleActionFocus();
        },
        error: err => {
          this.rows = [];
          this.loading = false;
          this.loadError = true;
          this.forbidden = (err as { status?: number })?.status === 403;
          this.settleActionFocus();
        },
      });
  }

  fmtAmount(value: number): string {
    return Math.abs(value).toLocaleString(appLocale(this.currentLang), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  /** A balance: a minus sign only when it is below zero. */
  fmtBalance(value: number | null): string {
    if (value === null) return EMPTY;
    return `${value < 0 ? '−' : ''}${this.fmtAmount(value)}`;
  }

  attachmentName(a: PendingAttachmentView, index: number): string {
    return a.fileName || this.translate.instant('d3.wallet.approvals.attachmentFallback', { n: index + 1 });
  }

  formatDate(date: Date | null): string {
    if (!date) return EMPTY;
    const locale = this.currentLang === 'en' ? enUS : ar;
    // BUG-4377: the date cell wraps (BUG-4376), so at 1280–1440 «م» fell alone onto the
    // next line. Non-breaking spaces (\u00A0) keep «2026 |» and «03:50 م» together: the only
    // break left is after «|» — the date on one line, the time on the next.
    return `${format(date, 'd MMMM yyyy', { locale })}\u00A0| ${format(date, 'hh:mm', { locale })}\u00A0${format(date, 'a', { locale })}`;
  }

  approve(row: PendingRow): void {
    this.decide(row, 'approve');
  }

  reject(row: PendingRow): void {
    this.decide(row, 'reject');
  }

  private decide(row: PendingRow, mode: 'approve' | 'reject'): void {
    const id = row.item.id;
    if (this.busy.has(id)) return;
    const trigger = captureDialogTrigger();
    // Cancel / Esc keep MatDialog's own focus restore — the row's button is still enabled then.
    const ref = this.dialog.open(WalletDecisionDialogComponent, {
      width: '520px',
      maxWidth: '94vw',
      data: {
        mode,
        amountText: `${row.isCredit ? '+' : '−'}${this.fmtAmount(row.amount)}`,
        isCredit: row.isCredit,
        merchantLabel: row.merchantLabel,
        merchantIdHint: row.merchantIdHint,
        requestedBy: row.requestedBy,
        currentBalanceText: row.currentBalance === null ? null : this.fmtBalance(row.currentBalance),
        balanceAfterText: row.balanceAfter === null ? null : this.fmtBalance(row.balanceAfter),
        insufficientBalance: row.insufficientBalance,
        currencyIconSrc: this.currencyIconSrc,
        isTextCurrency: this.isTextCurrency,
      } as WalletDecisionDialogData,
    });

    ref.afterClosed().subscribe((result?: WalletDecisionDialogResult) => {
      if (!result) return;
      this.busy.add(id);
      // The row's buttons lock now, so focus would fall to <body> — park it on the heading (BUG-3882).
      this.restoreActionFocus(trigger);
      const request$: Observable<unknown> = mode === 'approve'
        ? this.service.approveAdjustment(id)
        : this.service.rejectAdjustment(id, result.reason);
      // Never auto-retried; on any failure the list is reloaded so a request
      // handled meanwhile by another admin disappears instead of being retried.
      request$.subscribe({
        next: () => {
          this.busy.delete(id);
          this.rows = this.rows.filter(r => r.item.id !== id);
          this.toastr.success(this.translate.instant(
            mode === 'approve' ? 'd3.wallet.approvals.approvedToast' : 'd3.wallet.approvals.rejectedToast'
          ));
          // The row is gone, so this lands on the heading.
          this.restoreActionFocus(trigger);
        },
        error: err => {
          this.busy.delete(id);
          this.toastr.error(resolveWalletError(err, this.translate));
          const status = (err as { status?: number })?.status;
          if (status === 404 || status === 409 || walletErrorCode(err)) this.load();
          this.restoreActionFocus(trigger);
        },
      });
    });
  }

  /**
   * BUG-3882: after a decision focus goes back to the row's button, or to the queue heading when
   * that row is locked or gone. If the decision started a reload, it is checked again once the new
   * rows have rendered.
   */
  private restoreActionFocus(trigger: HTMLElement | null): void {
    if (this.destroyed) return;
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
    if (this.loading) this.focusAfterLoad = trigger;
  }

  private settleActionFocus(): void {
    if (this.destroyed || this.focusAfterLoad === undefined) return;
    const trigger = this.focusAfterLoad;
    this.focusAfterLoad = undefined;
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
  }

  private toRow(i: WalletPendingAdjustment): PendingRow {
    const category = i.category ? this.categories.find(c => c.value === i.category) : undefined;
    const categoryName = (category && (this.currentLang === 'en' ? category.nameEn : category.nameAr))
      || i.category || EMPTY;
    const amount = Number(i.amount) || 0;
    const shortId = shortAccountId(i.accountId);
    const name = pendingMerchantName(i, this.currentLang);
    const balance = pendingBalance(i);
    return {
      item: i,
      // BUG-4132: the trade name — the first characters of the id are shared by different merchants.
      merchantLabel: name || shortId || EMPTY,
      merchantIdHint: name && shortId ? shortId : null,
      isCredit: amount > 0,
      amount,
      categoryName,
      reason: i.reason?.trim() || EMPTY,
      requestedBy: i.requestedByAdminName?.trim() || null,
      date: parseApiUtc(i.createdAt),
      currentBalance: balance.current,
      balanceAfter: balance.after,
      insufficientBalance: balance.insufficient,
      attachments: pendingAttachments(i),
      attachmentCount: pendingAttachmentCount(i),
    };
  }
}
