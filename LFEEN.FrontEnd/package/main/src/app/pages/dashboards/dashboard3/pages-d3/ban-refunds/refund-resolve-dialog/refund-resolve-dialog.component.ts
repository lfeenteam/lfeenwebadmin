import { ChangeDetectorRef, Component, DestroyRef, ElementRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { formatSarAmount } from 'src/app/utils/locale-format.util';
import { focusAfterRender } from 'src/app/utils/dialog-trigger-focus.util';
import {
  ListingBanRefund,
  MarkBanRefundResolvedRequest,
  NO_REFUND_NOTE_MIN_LENGTH,
  NO_REFUND_REASON_OPTIONS,
  NO_REFUND_WALLET_CREDIT,
  NoRefundReasonCategory,
  REFUND_GATEWAY_REFERENCE_MAX_LENGTH,
  REFUND_NOTE_MAX_LENGTH,
} from '../../../interfaces/listing-ban.model';
import { ListingBanService } from '../../../services/listing-ban.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import { NumericInputDirective } from '../../../directives/numeric-input.directive';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';
import { FieldErrorDirective } from '../../../directives/field-error.directive';
import { focusFirstInvalid } from 'src/app/utils/focus-first-invalid.util';
import { hasAtMostDecimals } from '../../../utils/number-validators';
import { AMOUNT_SLOT, AmountSentence, splitAtAmount } from '../../../utils/amount-sentence.util';
import { LpRiyalComponent } from '../../lfeen-payments/lp-riyal/lp-riyal.component';

/** SAR is stored with halalas only; a third place would be rounded silently (BUG-3828). */
const AMOUNT_DECIMALS = 2;

/**
 * The backend uses one code for every reason the refund can't be recorded (amount ≤ 0, too many
 * decimals, above what's owed, booking gone, no payment to refund), so its own message is shown.
 * Our text is only the fallback when that message is missing (BUG-3828).
 */
const RECORD_FAILED = 'REFUND_RECORD_FAILED';

export interface RefundResolveDialogData {
  row: ListingBanRefund;
  /** Localized currency label for the copy, e.g. "ر.س". */
  currencyLabel: string;
}

/** The row changed underneath us — the caller reloads the list. */
const STALE_CODES = new Set(['REFUND_NOT_IN_MANUAL_REVIEW', 'NOT_FOUND']);

/** BUG-1481 validation codes, explained in our words next to the form. */
const ERROR_KEYS: Record<string, string> = {
  NO_REFUND_REASON_REQUIRED:     'd3.banRefunds.resolveDialog.errors.reasonRequired',
  NO_REFUND_NOTE_TOO_SHORT:      'd3.banRefunds.resolveDialog.errors.noteTooShort',
  WALLET_CREDIT_AMOUNT_REQUIRED: 'd3.banRefunds.resolveDialog.errors.walletAmountRequired',
  NO_CLIENT_FOR_WALLET_CREDIT:   'd3.banRefunds.resolveDialog.errors.noClientForWallet',
};

export type RefundResolveMode = 'gateway' | 'noRefund';

export type RefundResolveResult =
  | { kind: 'resolved'; row: ListingBanRefund }
  | { kind: 'stale'; message: string };

/**
 * Closes a ManualReview ban refund (BUG-1481) — either a refund the admin already made through
 * the gateway dashboard, or a case settled without one (rebooked, wallet credit, waived, other).
 * Sends the request itself so a rejected value can be fixed in place. Closes with the result,
 * or undefined when dismissed.
 */
@Component({
  selector: 'app-refund-resolve-dialog',
  standalone: true,
  imports: [LpRiyalComponent, RovingFocusDirective, FormsModule, TablerIconsModule, TranslateModule, NumericInputDirective, FieldErrorDirective],
  templateUrl: './refund-resolve-dialog.component.html',
  styleUrls: ['../../esim/esim-refund-dialog/esim-refund-dialog.component.scss', './refund-resolve-dialog.component.scss'],
})
export class RefundResolveDialogComponent {
  private dialogRef = inject(MatDialogRef<RefundResolveDialogComponent, RefundResolveResult | undefined>);
  readonly data = inject<RefundResolveDialogData>(MAT_DIALOG_DATA);
  private banService = inject(ListingBanService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private cdr = inject(ChangeDetectorRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly noteMax = REFUND_NOTE_MAX_LENGTH;
  readonly noteMin = NO_REFUND_NOTE_MIN_LENGTH;
  readonly referenceMax = REFUND_GATEWAY_REFERENCE_MAX_LENGTH;
  readonly reasonOptions = NO_REFUND_REASON_OPTIONS;

  mode: RefundResolveMode = 'gateway';
  /** Gateway: prefilled with what is still owed. Wallet credit: typed by the admin. */
  amount: number | string | null = this.data.row.amount > 0 ? this.data.row.amount : null;
  gatewayReference = '';
  reasonCategory: NoRefundReasonCategory | null = null;
  note = '';
  attachmentUrl = '';

  submitting = false;
  submitted = false;
  serverError: string | null = null;

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get amountText(): string {
    return formatSarAmount(this.data.row.amount ?? 0, this.translate.currentLang);
  }

  get isWalletCredit(): boolean {
    return this.mode === 'noRefund' && this.reasonCategory === NO_REFUND_WALLET_CREDIT;
  }

  /** The amount field is the same request field in both uses: gateway refund, or wallet credit. */
  get showsAmount(): boolean {
    return this.mode === 'gateway' || this.isWalletCredit;
  }

  get noteLength(): number {
    return this.note.trim().length;
  }

  setMode(mode: RefundResolveMode): void {
    if (this.submitting || this.mode === mode) return;
    this.mode = mode;
    this.submitted = false;
    this.serverError = null;
    // The gateway amount defaults to what's owed; a wallet credit starts empty so it's a conscious choice.
    this.amount = mode === 'gateway' && this.data.row.amount > 0 ? this.data.row.amount : null;
  }

  /** Riyal amounts show the riyal symbol, like the list; other currencies keep their code as text. */
  get isSar(): boolean {
    const code = this.data.row.currencyCode;
    return !code || code.toUpperCase() === 'SAR';
  }

  /** The intro sentence, split around the amount so the riyal symbol can sit next to it. */
  get descSentence(): AmountSentence {
    return splitAtAmount(this.translate.instant('d3.banRefunds.resolveDialog.desc', {
      booking: this.data.row.bookingNumber || '—', amount: AMOUNT_SLOT,
    }));
  }

  /** The amount error, split the same way ("can't exceed what's due 100 + symbol"). */
  get amountErrorSentence(): AmountSentence {
    return splitAtAmount(this.amountError ? this.translate.instant(this.amountError, { amount: AMOUNT_SLOT, currency: '' }) : '');
  }

  private get parsedAmount(): number {
    return this.amount === null || this.amount === '' ? NaN : Number(this.amount);
  }

  /** Translation key of the amount's problem, or null when valid / not asked. */
  get amountError(): string | null {
    if (!this.showsAmount) return null;
    if (this.amount === null || this.amount === '') return 'd3.banRefunds.resolveDialog.errors.amountRequired';
    const n = this.parsedAmount;
    if (!Number.isFinite(n) || n <= 0) return 'd3.banRefunds.resolveDialog.errors.amountPositive';
    // Both uses: a gateway refund and a wallet credit (BUG-3828).
    if (!hasAtMostDecimals(n, AMOUNT_DECIMALS)) return 'd3.banRefunds.resolveDialog.errors.amountDecimals';
    if (this.mode === 'gateway' && this.data.row.amount > 0 && n > this.data.row.amount) {
      return 'd3.banRefunds.resolveDialog.errors.amountAbove';
    }
    return null;
  }

  get reasonError(): string | null {
    return this.mode === 'noRefund' && !this.reasonCategory ? 'd3.banRefunds.resolveDialog.errors.reasonRequired' : null;
  }

  get noteError(): string | null {
    return this.mode === 'noRefund' && this.noteLength < this.noteMin ? 'd3.banRefunds.resolveDialog.errors.noteTooShort' : null;
  }

  get attachmentError(): string | null {
    const url = this.attachmentUrl.trim();
    if (this.mode !== 'noRefund' || !url) return null;
    return /^https?:\/\/\S+$/i.test(url) ? null : 'd3.banRefunds.resolveDialog.errors.attachmentInvalid';
  }

  private get hasErrors(): boolean {
    return !!(this.amountError || this.reasonError || this.noteError || this.attachmentError);
  }

  /** Already checked to two places; this only drops float noise such as 0.1 + 0.2. */
  private get roundedAmount(): number {
    return Math.round(this.parsedAmount * 100) / 100;
  }

  private buildRequest(): MarkBanRefundResolvedRequest {
    const note = this.note.trim();
    if (this.mode === 'gateway') {
      const reference = this.gatewayReference.trim();
      return {
        resolvedWithoutRefund: false,
        refundedAmount: this.roundedAmount,
        gatewayReference: reference || null,
        note: note || null,
      };
    }
    const attachment = this.attachmentUrl.trim();
    return {
      resolvedWithoutRefund: true,
      noRefundReasonCategory: this.reasonCategory,
      note,
      // Only meaningful for WalletCredit (the SAR credited to the guest's points wallet).
      refundedAmount: this.isWalletCredit ? this.roundedAmount : null,
      attachmentUrl: attachment || null,
    };
  }

  submit(): void {
    this.submitted = true;
    if (this.submitting) return;
    if (this.hasErrors) {
      // Land on the first wrong field so its reason is read out (BUG-4210).
      focusFirstInvalid(this.cdr, this.host.nativeElement);
      return;
    }
    this.submitting = true;
    this.serverError = null;
    this.banService.markRefundResolved(this.data.row.id, this.buildRequest())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: row => this.dialogRef.close({ kind: 'resolved', row }),
        error: (err: HttpErrorResponse) => {
          this.submitting = false;
          const code: string = err?.error?.errorCode ?? '';
          const message: string = (err?.error?.errors?.[0]?.message ?? err?.error?.message ?? '').trim();
          if (STALE_CODES.has(code)) {
            this.dialogRef.close({
              kind: 'stale',
              message: this.translate.instant(code === 'NOT_FOUND' ? 'd3.banRefunds.errors.notFound' : 'd3.banRefunds.errors.notInManualReview'),
            });
            return;
          }
          this.serverError = this.errorText(err, code, message);
          // The confirm button had focus and was disabled while sending (BUG-3882).
          focusAfterRender(this.cdr, this.host.nativeElement, '.rf-server-error', 'button[type="submit"]');
        },
      });
  }

  private errorText(err: HttpErrorResponse, code: string, message: string): string {
    const key = ERROR_KEYS[code];
    if (key) return this.translate.instant(key, { min: this.noteMin, amount: this.amountText, currency: this.data.currencyLabel });
    // A timeout or dropped connection may still have closed the case — check before resending.
    if (!err?.status) return this.translate.instant('d3.banRefunds.resolveDialog.errors.uncertain');
    if (err.status === 403) return this.translate.instant('d3.listingBan.errors.forbidden');
    const transport = transportErrorMessage(err, this.translate);
    if (transport) return transport;
    if (message && err.status < 500) return message;
    if (code === RECORD_FAILED) return this.translate.instant('d3.banRefunds.resolveDialog.errors.recordFailed');
    return this.translate.instant(err.status >= 500 ? 'd3.listingBan.errors.serviceUnavailable' : 'd3.toast.errorOp');
  }

  close(): void {
    if (!this.submitting) this.dialogRef.close(undefined);
  }
}
