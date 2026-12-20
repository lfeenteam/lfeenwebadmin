import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';
import { BookingService } from '../../services/booking.service';
import { PermissionService } from '../../../../services/permission.service';
import {
  BOOKING_CANCEL_FULL_REFUND_PERMISSION,
  BOOKING_FAULT_CLASSIFICATION_OPTIONS,
  BOOKING_STATUS_OPTIONS,
  BookingFaultClassification,
  CANCEL_REASON_MAX_LENGTH,
  FULL_REFUND_REASON_MIN_LENGTH,
} from '../../interfaces/booking.model';

export interface CancelBookingDialogData {
  bookingId: string;
  bookingNumber: string;
}

const DLG = 'd3.bookings.cancelBookingDialog.';
const ERR = DLG + 'errors.';
const FR = DLG + 'fullRefund.';

/**
 * errorCodes POST bookings/{id}/cancel returns (BUG-4094).
 * `form`: something the admin entered (or the full-refund switch) is the problem, so the
 * dialog stays open to fix it. `booking`: the booking itself can no longer be cancelled from
 * here, so the reason is shown and the dialog closes to refresh the list with its real state.
 * Any other code falls back to the generic error toast.
 */
export const CANCEL_BOOKING_ERRORS: Record<string, { key: string; scope: 'form' | 'booking' }> = {
  CANCELLATION_REASON_REQUIRED:    { key: DLG + 'reasonRequiredError', scope: 'form' },
  CANCELLATION_REASON_TOO_LONG:    { key: ERR + 'reasonTooLong',       scope: 'form' },
  FAULT_CLASSIFICATION_REQUIRED:   { key: FR + 'faultRequired',        scope: 'form' },
  FULL_REFUND_NOTE_TOO_SHORT:      { key: FR + 'reasonTooShort',       scope: 'form' },
  // Only the full refund is refused — a normal cancel is still allowed.
  FULL_REFUND_PERMISSION_REQUIRED: { key: FR + 'forbidden',            scope: 'form' },
  // The cancellation policy refuses a normal cancel (BUG-4557); the full refund override skips
  // it, so the dialog stays open. The server's own (already translated) reason is shown first.
  CANCELLATION_POLICY_REJECTED:    { key: ERR + 'policyRejected',      scope: 'form' },
  BOOKING_NOT_FOUND:               { key: ERR + 'notFound',            scope: 'booking' },
  NOT_FOUND:                       { key: ERR + 'notFound',            scope: 'booking' },
  // A booking the host created: it can't be managed from the admin panel.
  FORBIDDEN:                       { key: ERR + 'hostBooking',         scope: 'booking' },
  BOOKING_ALREADY_CHECKED_IN:      { key: ERR + 'alreadyCheckedIn',    scope: 'booking' },
  BOOKING_NOT_CANCELLABLE:         { key: ERR + 'notCancellable',      scope: 'booking' },
};

const has = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

@Component({
  selector: 'app-cancel-booking-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './cancel-booking-dialog.component.html',
  styleUrl: './cancel-booking-dialog.component.scss'
})
export class CancelBookingDialogComponent {
  public dialogRef = inject(MatDialogRef<CancelBookingDialogComponent>);
  public data = inject<CancelBookingDialogData>(MAT_DIALOG_DATA);
  private translate = inject(TranslateService);
  private bookingService = inject(BookingService);
  private toastr = inject(ToastrService);
  private perms = inject(PermissionService);

  readonly faultOptions = BOOKING_FAULT_CLASSIFICATION_OPTIONS;
  readonly minReasonLength = FULL_REFUND_REASON_MIN_LENGTH;
  readonly maxReasonLength = CANCEL_REASON_MAX_LENGTH;
  /** BUG-1302: the override is a separate permission from a normal cancel. */
  readonly canFullRefund = this.perms.has(BOOKING_CANCEL_FULL_REFUND_PERMISSION);

  reason = '';
  submitting = false;

  // ── Full refund override (off by default: the dialog then works exactly as before) ──
  fullRefund = false;
  faultClassification: BookingFaultClassification | null = null;

  /** BUG-4557: why the cancellation policy refused the last attempt, shown inside the dialog. */
  policyRejection: string | null = null;

  constructor() {
    // Esc / backdrop ask first when a reason / override was entered; never mid-request (BUG-4246).
    guardDialogDismiss({
      dialogRef: this.dialogRef,
      isDirty: () => !!this.reason.trim() || this.fullRefund || !!this.faultClassification,
      isBusy: () => this.submitting,
    });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get reasonLength(): number {
    return this.reason.trim().length;
  }

  get reasonTooShort(): boolean {
    return this.fullRefund && this.reasonLength < this.minReasonLength;
  }

  get reasonTooLong(): boolean {
    return this.reasonLength > this.maxReasonLength;
  }

  get canSubmit(): boolean {
    if (this.submitting || !this.reasonLength || this.reasonTooLong) return false;
    if (!this.fullRefund) return true;
    return !!this.faultClassification && !this.reasonTooShort;
  }

  onFullRefundToggle(on: boolean): void {
    this.fullRefund = on;
    if (!on) this.faultClassification = null;
  }

  confirm(): void {
    if (this.submitting) return;
    if (!this.reasonLength) {
      this.toastr.error(this.translate.instant(DLG + 'reasonRequiredError'));
      return;
    }
    if (this.reasonTooLong) {
      this.toastr.error(this.translate.instant(ERR + 'reasonTooLong', { max: this.maxReasonLength }));
      return;
    }
    if (this.fullRefund && !this.faultClassification) {
      this.toastr.error(this.translate.instant(FR + 'faultRequired'));
      return;
    }
    if (this.reasonTooShort) {
      this.toastr.error(this.translate.instant(FR + 'reasonTooShort', { min: this.minReasonLength }));
      return;
    }

    const override = this.fullRefund && this.faultClassification
      ? { fullRefund: true as const, faultClassification: this.faultClassification }
      : undefined;

    this.submitting = true;
    this.policyRejection = null;
    this.bookingService
      .cancelBooking(this.data.bookingId, this.reason.trim(), override)
      .subscribe({
        next: () => {
          this.toastr.success(this.translate.instant('d3.toast.successOp'));
          this.dialogRef.close(true);
        },
        error: (err: HttpErrorResponse) => this.onError(err),
      });
  }

  private onError(err: HttpErrorResponse): void {
    this.submitting = false;
    const code = err?.error?.errorCode;
    const known = typeof code === 'string' && has(CANCEL_BOOKING_ERRORS, code) ? CANCEL_BOOKING_ERRORS[code] : null;

    if (!known) {
      this.toastr.error(this.translate.instant(this.legacyErrorKey(err), { min: this.minReasonLength }));
      return;
    }

    if (code === 'BOOKING_NOT_CANCELLABLE') {
      this.toastr.error(this.notCancellableMessage(err?.error?.data?.holdStatus));
    } else if (code === 'CANCELLATION_POLICY_REJECTED') {
      const serverMessage = typeof err?.error?.message === 'string' ? err.error.message.trim() : '';
      const reason: string = serverMessage || this.translate.instant(known.key);
      this.policyRejection = reason;
      this.toastr.error(reason);
    } else {
      this.toastr.error(this.translate.instant(known.key, { min: this.minReasonLength, max: this.maxReasonLength }));
    }
    // The booking can't be cancelled from here any more: refresh the list so its real state shows.
    if (known.scope === 'booking') this.dialogRef.close(true);
  }

  /** Names the booking's status when the server sends one the panel knows, e.g. «منتهي». */
  private notCancellableMessage(holdStatus: unknown): string {
    const option = typeof holdStatus === 'string'
      ? BOOKING_STATUS_OPTIONS.find(o => o.value !== 'all' && o.value !== 'Unknown' && o.value === holdStatus)
      : undefined;
    return option
      ? this.translate.instant(ERR + 'notCancellableStatus', { status: this.translate.instant(option.labelKey) })
      : this.translate.instant(ERR + 'notCancellable');
  }

  /**
   * An API without the BUG-4094 codes: a missing full-refund permission answered an empty 403,
   * and the two full-refund checks came back without their code. Kept until that API is gone.
   */
  private legacyErrorKey(err: HttpErrorResponse): string {
    if (!this.fullRefund) return 'd3.toast.errorOp';
    if (err?.status === 403) return FR + 'forbidden';
    const message = String(err?.error?.message ?? '').toLowerCase();
    if (message.includes('fault classification')) return FR + 'faultRequired';
    if (message.includes('at least 10 characters')) return FR + 'reasonTooShort';
    return 'd3.toast.errorOp';
  }
}
