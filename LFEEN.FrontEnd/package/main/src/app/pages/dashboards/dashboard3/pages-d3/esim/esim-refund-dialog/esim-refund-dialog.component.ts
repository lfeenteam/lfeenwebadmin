import { ChangeDetectorRef, Component, DestroyRef, ElementRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { appLocale } from 'src/app/utils/locale-format.util';
import { focusAfterRender } from 'src/app/utils/dialog-trigger-focus.util';
import { ESIM_REFUND_REASON_MAX_LENGTH, EsimOrder } from '../interfaces/esim.model';
import { resolveEsimError } from '../interfaces/esim-error.util';
import { EsimService } from '../services/esim.service';
import { NumericInputDirective } from '../../../directives/numeric-input.directive';
import { FieldErrorDirective } from '../../../directives/field-error.directive';
import { focusFirstInvalid } from 'src/app/utils/focus-first-invalid.util';

export interface EsimRefundDialogData {
  orderId: string;
  packageName: string;
  totalSar: number;
  refundedSar: number;
  /** The most this refund may be (refundableRemainingSar). */
  remainingSar: number;
}

/**
 * refunded = done; refresh = the order changed while the dialog was open (another refund ran,
 * or the backend says it can't be refunded any more), so the caller should re-fetch.
 */
export type EsimRefundResult = { kind: 'refunded'; order: EsimOrder } | { kind: 'refresh' };

/**
 * True when the amount fits in halalas (at most two decimal places), the same rule the backend
 * applies with PrecisionScale(12, 2). The gateways round to two places and the order stores
 * decimal(18,2), so 5.005 or 0.001 would refund a different amount than the one recorded.
 * String(n) is used instead of n * 100 so float noise (1.1 * 100 = 110.00000000000001) can't
 * reject a valid amount; a tiny value like 1e-7 has no plain-decimal form and is rejected.
 */
export function hasAtMostTwoDecimals(n: number): boolean {
  return /^\d+(\.\d{1,2})?$/.test(String(n));
}

/** Codes that mean our numbers are out of date. */
const STALE_CODES = new Set(['ESIM_REFUND_IN_PROGRESS', 'ESIM_ORDER_NOT_REFUNDABLE', 'ESIM_REFUND_TOO_LARGE']);

/**
 * Refunds an eSIM order in full (amount left empty) or in part. Sends the request itself so a
 * rejected amount can be fixed without reopening.
 */
@Component({
  selector: 'app-esim-refund-dialog',
  standalone: true,
  imports: [FormsModule, TablerIconsModule, TranslateModule, NumericInputDirective, FieldErrorDirective],
  templateUrl: './esim-refund-dialog.component.html',
  styleUrls: ['./esim-refund-dialog.component.scss', './esim-refund-dialog-layout.scss']
})
export class EsimRefundDialogComponent {
  private dialogRef = inject(MatDialogRef<EsimRefundDialogComponent, EsimRefundResult | undefined>);
  readonly data = inject<EsimRefundDialogData>(MAT_DIALOG_DATA);
  private service = inject(EsimService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private cdr = inject(ChangeDetectorRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly maxLength = ESIM_REFUND_REASON_MAX_LENGTH;
  /** Bound to a number input: null/'' when empty. */
  amount: number | string | null = null;
  reason = '';
  submitting = false;
  submitted = false;
  serverError: string | null = null;
  /** The backend reported the order changed — tell the caller to re-fetch on close. */
  private stale = false;

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  fmt(value: number): string {
    return (value ?? 0).toLocaleString(appLocale(this.translate.currentLang), {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  }

  private get parsedAmount(): number | null {
    if (this.amount === null || this.amount === '') return null;
    const n = Number(this.amount);
    return Number.isFinite(n) ? n : NaN;
  }

  /** Translation key of the amount's problem, or null when valid. */
  get amountError(): string | null {
    const n = this.parsedAmount;
    if (n === null) return null;
    if (Number.isNaN(n) || n <= 0) return 'd3.esim.refund.errors.amountPositive';
    if (!hasAtMostTwoDecimals(n)) return 'd3.esim.refund.errors.amountTooManyDecimals';
    if (n > this.data.remainingSar) return 'd3.esim.refund.errors.amountAboveRemaining';
    return null;
  }

  // ── Layout helpers (display only) ──

  get currencyIconSrc(): string {
    return this.translate.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get isEn(): boolean {
    return this.translate.currentLang === 'en';
  }

  fmtMoney(value: number): string {
    return (value ?? 0).toLocaleString(appLocale(this.translate.currentLang), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  /** What this refund would return: the typed amount, or everything left when empty; 0 while invalid. */
  get refundNow(): number {
    const n = this.parsedAmount;
    if (n === null) return this.data.remainingSar;
    return this.amountError ? 0 : n;
  }

  get remainingAfter(): number {
    return Math.max(0, this.data.remainingSar - this.refundNow);
  }

  sharePct(value: number): number {
    return this.data.totalSar > 0 ? Math.min(100, (value / this.data.totalSar) * 100) : 0;
  }

  readonly quickShares = [1, 0.5, 0.25];

  /** 1 = everything left (an empty amount, as the API expects); otherwise a share rounded to halalas. */
  setShare(share: number): void {
    if (this.submitting) return;
    this.amount = share === 1 ? null : Math.floor(this.data.remainingSar * share * 100) / 100;
  }

  isShare(share: number): boolean {
    const n = this.parsedAmount;
    if (share === 1) return n === null;
    return n !== null && Math.abs(n - Math.floor(this.data.remainingSar * share * 100) / 100) < 0.001;
  }

  readonly presetReasons = ['notReceived', 'installFailed', 'guestCancelled'];

  usePreset(key: string): void {
    if (this.submitting) return;
    this.reason = this.translate.instant(`d3.esim.layout.reasons.${key}`).slice(0, this.maxLength);
  }

  get reasonError(): string | null {
    return this.reason.trim() ? null : 'd3.esim.refund.errors.reasonRequired';
  }

  submit(): void {
    this.submitted = true;
    if (this.submitting) return;
    if (this.amountError || this.reasonError) {
      // Land on the first wrong field so its reason is read out (BUG-4210).
      focusFirstInvalid(this.cdr, this.host.nativeElement);
      return;
    }
    this.submitting = true;
    this.serverError = null;
    this.service.refundOrder(this.data.orderId, { amount: this.parsedAmount, reason: this.reason.trim() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: order => this.dialogRef.close({ kind: 'refunded', order }),
        error: (err: HttpErrorResponse) => {
          this.submitting = false;
          if (STALE_CODES.has(err?.error?.errorCode ?? '')) this.stale = true;
          // A timeout or dropped connection may still have refunded — don't invite a blind resend.
          this.serverError = !err?.status
            ? this.translate.instant('d3.esim.refund.errors.uncertain')
            : resolveEsimError(err, this.translate, 'orderNotFound');
          if (!err?.status) this.stale = true;
          // The confirm button had focus and was disabled while sending (BUG-3882).
          focusAfterRender(this.cdr, this.host.nativeElement, '.ezr-server', 'button[type="submit"]');
        },
      });
  }

  close(): void {
    if (this.submitting) return;
    this.dialogRef.close(this.stale ? { kind: 'refresh' } : undefined);
  }
}
