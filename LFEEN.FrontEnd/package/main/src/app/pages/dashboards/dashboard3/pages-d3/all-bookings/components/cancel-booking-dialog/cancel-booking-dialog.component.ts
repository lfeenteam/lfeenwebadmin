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
  BookingFaultClassification,
  FULL_REFUND_REASON_MIN_LENGTH,
} from '../../interfaces/booking.model';

export interface CancelBookingDialogData {
  bookingId: string;
  bookingNumber: string;
}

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
  /** BUG-1302: the override is a separate permission from a normal cancel. */
  readonly canFullRefund = this.perms.has(BOOKING_CANCEL_FULL_REFUND_PERMISSION);

  reason = '';
  submitting = false;

  // ── Full refund override (off by default: the dialog then works exactly as before) ──
  fullRefund = false;
  faultClassification: BookingFaultClassification | null = null;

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

  get canSubmit(): boolean {
    if (this.submitting || !this.reasonLength) return false;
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
      this.toastr.error(this.translate.instant('d3.bookings.cancelBookingDialog.reasonRequiredError'));
      return;
    }
    if (this.fullRefund && !this.faultClassification) {
      this.toastr.error(this.translate.instant('d3.bookings.cancelBookingDialog.fullRefund.faultRequired'));
      return;
    }
    if (this.reasonTooShort) {
      this.toastr.error(this.translate.instant('d3.bookings.cancelBookingDialog.fullRefund.reasonTooShort', { min: this.minReasonLength }));
      return;
    }

    const override = this.fullRefund && this.faultClassification
      ? { fullRefund: true as const, faultClassification: this.faultClassification }
      : undefined;

    this.submitting = true;
    this.bookingService
      .cancelBooking(this.data.bookingId, this.reason.trim(), override)
      .subscribe({
        next: () => {
          this.toastr.success(this.translate.instant('d3.toast.successOp'));
          this.dialogRef.close(true);
        },
        error: (err: HttpErrorResponse) => {
          this.submitting = false;
          this.toastr.error(this.translate.instant(this.errorKey(err), { min: this.minReasonLength }));
        },
      });
  }

  private errorKey(err: HttpErrorResponse): string {
    if (!this.fullRefund) return 'd3.toast.errorOp';
    // Without Bookings.CancelFullRefund the override answers 403 even for an admin who can cancel normally.
    if (err?.status === 403) return 'd3.bookings.cancelBookingDialog.fullRefund.forbidden';
    // The backend's two validation errors match the checks done above; the messages identify them.
    const message = String(err?.error?.message ?? '').toLowerCase();
    if (message.includes('fault classification')) return 'd3.bookings.cancelBookingDialog.fullRefund.faultRequired';
    if (message.includes('at least 10 characters')) return 'd3.bookings.cancelBookingDialog.fullRefund.reasonTooShort';
    return 'd3.toast.errorOp';
  }
}
