import { ChangeDetectorRef, Component, DestroyRef, ElementRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatDialog, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { filter } from 'rxjs';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import { focusAfterRender } from 'src/app/utils/dialog-trigger-focus.util';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { formatSarAmount } from 'src/app/utils/locale-format.util';
import {
  CancellationRefund, RESOLVE_NOTE_MAX_LENGTH, RESOLVE_REFERENCE_MAX_LENGTH, hasRefundDue, refundDue,
} from '../cancellation-refund.model';
import { CancellationRefundsService } from '../cancellation-refunds.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import { NumericInputDirective } from '../../../directives/numeric-input.directive';
import { hasAtMostDecimals } from '../../../utils/number-validators';
import { AMOUNT_SLOT, AmountSentence, splitAtAmount } from '../../../utils/amount-sentence.util';
import { LpRiyalComponent } from '../../lfeen-payments/lp-riyal/lp-riyal.component';

/** SAR is stored with halalas only; a third place would be rounded silently (BUG-3828). */
const AMOUNT_DECIMALS = 2;
import { FieldErrorDirective } from '../../../directives/field-error.directive';
import { focusFirstInvalid } from 'src/app/utils/focus-first-invalid.util';

export interface CancellationResolveDialogData {
  row: CancellationRefund;
  /** Localized currency label for the copy, e.g. "ر.س". */
  currencyLabel: string;
}

/** Errors that mean the row changed underneath us — the caller reloads the list. */
export const RESOLVE_STALE_CODES = new Set(['REFUND_NOT_IN_MANUAL_REVIEW', 'NOT_FOUND']);

export type CancellationResolveResult =
  | { kind: 'resolved'; row: CancellationRefund }
  | { kind: 'stale'; message: string };

/**
 * Closes a stalled refund that was paid back outside the system. Sends the request itself so a
 * rejected amount can be fixed in place. Closes with the result, or undefined when dismissed.
 */
@Component({
  selector: 'app-cancellation-resolve-dialog',
  standalone: true,
  imports: [LpRiyalComponent,FormsModule, TablerIconsModule, TranslateModule, NumericInputDirective, FieldErrorDirective],
  templateUrl: './cancellation-resolve-dialog.component.html',
  styleUrl: '../../esim/esim-refund-dialog/esim-refund-dialog.component.scss'
})
export class CancellationResolveDialogComponent {
  private dialogRef = inject(MatDialogRef<CancellationResolveDialogComponent, CancellationResolveResult | undefined>);
  readonly data = inject<CancellationResolveDialogData>(MAT_DIALOG_DATA);
  private service = inject(CancellationRefundsService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private dialog = inject(MatDialog);
  private cdr = inject(ChangeDetectorRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly referenceMax = RESOLVE_REFERENCE_MAX_LENGTH;
  readonly noteMax = RESOLVE_NOTE_MAX_LENGTH;
  /**
   * What the guest is owed after the cancellation fee — the backend rejects anything above it
   * (TAS-3888). Falls back to the held amount while the backend doesn't send it.
   */
  readonly dueAmount: number = refundDue(this.data.row);
  /** Prefilled with what the booking still owes the guest (nothing when the fee took it all). */
  private readonly initialAmount: number | null = this.dueAmount > 0 ? this.dueAmount : null;
  amount: number | string | null = this.initialAmount;
  referenceNumber = '';
  note = '';
  submitting = false;
  submitted = false;
  serverError: string | null = null;
  /** A "leave without saving?" confirm is already showing. */
  private confirmingLeave = false;

  constructor() {
    // Opened with disableClose so a request in flight can't be hidden; Esc and the backdrop
    // still dismiss it otherwise, asking first when something was typed (BUG-3608).
    this.dialogRef.backdropClick().pipe(takeUntilDestroyed()).subscribe(() => this.dismiss());
    this.dialogRef.keydownEvents()
      .pipe(filter(e => e.key === 'Escape'), takeUntilDestroyed())
      .subscribe(() => this.dismiss());
  }

  private get isDirty(): boolean {
    const amount = this.amount === null || this.amount === '' ? null : Number(this.amount);
    return amount !== this.initialAmount || !!this.referenceNumber.trim() || !!this.note.trim();
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** The amount due, shown in the intro and in the "above what's due" error. */
  get amountText(): string {
    return formatSarAmount(this.dueAmount, this.translate.currentLang);
  }

  /** The fee cut what's due below what's held, so the held amount is shown too. */
  get showsHeld(): boolean {
    return hasRefundDue(this.data.row) && (this.data.row.amount ?? 0) > this.dueAmount;
  }

  get heldText(): string {
    return formatSarAmount(this.data.row.amount ?? 0, this.translate.currentLang);
  }

  /** "Held: 1,000 — the cancellation fee was taken off", split around the amount like the intro. */
  get heldSentence(): AmountSentence {
    return splitAtAmount(this.translate.instant('d3.cancellationRefunds.resolveDialog.heldHint', {
      amount: AMOUNT_SLOT, currency: '',
    }));
  }

  /** Riyal amounts show the riyal symbol, like the list; other currencies keep their code as text. */
  get isSar(): boolean {
    const code = this.data.row.currencyCode;
    return !code || code.toUpperCase() === 'SAR';
  }

  /** The intro sentence, split around the amount so the riyal symbol can sit next to it. */
  get descSentence(): AmountSentence {
    return splitAtAmount(this.translate.instant('d3.cancellationRefunds.resolveDialog.desc', {
      booking: this.data.row.bookingNumber || '—', amount: AMOUNT_SLOT, currency: '',
    }));
  }

  /** The amount error, split the same way ("can't exceed what's due (100 + symbol)"). */
  get amountErrorSentence(): AmountSentence {
    return splitAtAmount(this.amountError ? this.translate.instant(this.amountError, { amount: AMOUNT_SLOT, currency: '' }) : '');
  }

  private get parsedAmount(): number {
    return this.amount === null || this.amount === '' ? NaN : Number(this.amount);
  }

  /** Translation key of the amount's problem, or null when valid. */
  get amountError(): string | null {
    if (this.amount === null || this.amount === '') return 'd3.cancellationRefunds.resolveDialog.errors.amountRequired';
    const n = this.parsedAmount;
    if (!Number.isFinite(n) || n <= 0) return 'd3.cancellationRefunds.resolveDialog.errors.amountPositive';
    if (!hasAtMostDecimals(n, AMOUNT_DECIMALS)) return 'd3.cancellationRefunds.resolveDialog.errors.amountDecimals';
    // With refundDueAmount the cap always applies, 0 included (the fee took it all). Without it,
    // keep the old rule: cap at the held amount only when there is one.
    const capped = hasRefundDue(this.data.row) || this.dueAmount > 0;
    if (capped && Math.round(n * 100) > Math.round(this.dueAmount * 100)) return 'd3.cancellationRefunds.resolveDialog.errors.amountAbove';
    return null;
  }

  submit(): void {
    this.submitted = true;
    if (this.submitting) return;
    if (this.amountError) {
      // Land on the wrong field so its reason is read out (BUG-4210).
      focusFirstInvalid(this.cdr, this.host.nativeElement);
      return;
    }
    this.submitting = true;
    this.serverError = null;
    const reference = this.referenceNumber.trim();
    const note = this.note.trim();
    this.service.markResolved(this.data.row.id, {
      // Already checked to two places; this only drops float noise such as 0.1 + 0.2.
      refundedAmount: Math.round(this.parsedAmount * 100) / 100,
      ...(reference ? { referenceNumber: reference } : {}),
      ...(note ? { note } : {}),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: row => this.dialogRef.close({ kind: 'resolved', row }),
        error: (err: HttpErrorResponse) => {
          this.submitting = false;
          const code: string = err?.error?.errorCode ?? '';
          const message: string = (err?.error?.errors?.[0]?.message ?? err?.error?.message ?? '').trim();
          if (RESOLVE_STALE_CODES.has(code)) {
            this.dialogRef.close({
              kind: 'stale',
              message: message || this.translate.instant(code === 'NOT_FOUND'
                ? 'd3.cancellationRefunds.errors.notFound'
                : 'd3.cancellationRefunds.errors.notInManualReview'),
            });
            return;
          }
          this.serverError = this.errorText(err, message);
          // The confirm button had focus and was disabled while sending (BUG-3882).
          focusAfterRender(this.cdr, this.host.nativeElement, '.rf-server-error', 'button[type="submit"]');
        },
      });
  }

  private errorText(err: HttpErrorResponse, message: string): string {
    // A timeout or dropped connection may still have closed the case — check before resending.
    if (!err?.status) return this.translate.instant('d3.cancellationRefunds.resolveDialog.errors.uncertain');
    if (err.status === 403) return this.translate.instant('d3.cancellationRefunds.errors.forbiddenResolve');
    const transport = transportErrorMessage(err, this.translate);
    if (transport) return transport;
    // REFUND_RECORD_FAILED and validation errors carry their own explanation.
    if (message && err.status < 500) return message;
    return this.translate.instant(err.status >= 500 ? 'd3.cancellationRefunds.errors.network' : 'd3.toast.errorOp');
  }

  close(): void {
    if (!this.submitting) this.dialogRef.close(undefined);
  }

  /** Esc / backdrop: never mid-request, and only after confirming when the form was edited. */
  private dismiss(): void {
    if (this.submitting || this.confirmingLeave) return;
    if (!this.isDirty) {
      this.close();
      return;
    }
    this.confirmingLeave = true;
    confirmLeaveUnsaved(this.dialog).then(leave => {
      this.confirmingLeave = false;
      if (leave) this.close();
    });
  }
}
