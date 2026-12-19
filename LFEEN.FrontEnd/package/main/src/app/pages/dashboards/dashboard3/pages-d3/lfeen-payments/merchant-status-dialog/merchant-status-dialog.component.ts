import { Component, DestroyRef, EventEmitter, HostListener, Input, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { MatDialog } from '@angular/material/dialog';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import { LP_REASON_MAX } from '../lp-confirm-dialog/lp-confirm-dialog.component';
import {
  LFEEN_PAY_ERRORS, MERCHANT_STATUSES, MerchantStatus, PayMerchant, documentTypeKey, isUncertainWrite, lpErrorCode,
  lpErrorKey, merchantName,
} from '../lfeen-payments.model';

/**
 * Change a merchant's status (contract §4.3). The reason reaches the merchant as statusReason,
 * so it is required for restricted / suspended. Activating while documents are not accepted
 * answers 409 PAY_MERCHANT_DOCUMENTS_NOT_ACCEPTED: the dialog then lists them and offers
 * «تفعيل رغم نقص المستندات» behind an explicit check, which resends with force: true.
 */
@Component({
  selector: 'app-lp-merchant-status-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, TablerIconsModule, TranslateModule],
  templateUrl: './merchant-status-dialog.component.html',
  styleUrl: './merchant-status-dialog.component.scss',
})
export class LpMerchantStatusDialogComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private dialog = inject(MatDialog);
  /** A "leave without saving?" confirm is already showing. */
  private confirmingLeave = false;
  /** The status the form opened with (the "activate" shortcut pre-selects one) — not an edit. */
  private initialTarget: MerchantStatus | '' = '';

  @Input({ required: true }) merchant!: PayMerchant;
  @Input() dir: 'rtl' | 'ltr' = 'rtl';
  /** Pre-selects a status (e.g. the "activate" shortcut). */
  @Input() initialStatus: MerchantStatus | null = null;

  /** The reply (a merchant, or anything else — the parent reloads then). */
  @Output() saved = new EventEmitter<unknown>();
  @Output() closed = new EventEmitter<void>();

  readonly reasonMax = LP_REASON_MAX;
  target: MerchantStatus | '' = '';
  reason = '';
  touched = false;

  step: 'form' | 'force' = 'form';
  /** Documents the server said are missing (from the merchant we have). */
  missing: string[] = [];
  forceAck = false;

  busy = false;
  error: string | null = null;

  ngOnInit(): void {
    const preset = this.initialStatus && this.initialStatus !== this.merchant.status ? this.initialStatus : '';
    this.target = preset;
    this.initialTarget = preset;
  }

  get options(): MerchantStatus[] {
    return MERCHANT_STATUSES.filter(s => s !== this.merchant.status);
  }

  get name(): string {
    return merchantName(this.merchant, this.translate.currentLang || 'ar');
  }

  get reasonRequired(): boolean {
    return this.target === 'restricted' || this.target === 'suspended';
  }

  get reasonMissing(): boolean {
    return this.reasonRequired && !this.reason.trim();
  }

  /** Warn before sending: the merchant we have already lists documents not accepted. */
  get likelyMissing(): string[] {
    return this.target === 'active' ? this.merchant.missingAcceptedDocuments ?? [] : [];
  }

  docLabel(type: string): string {
    const key = documentTypeKey(type);
    return key ? this.translate.instant(key) : type;
  }

  submit(force = false): void {
    this.touched = true;
    if (this.busy || !this.target || this.reasonMissing) return;
    if (force && !this.forceAck) return;
    this.busy = true;
    this.error = null;
    const reason = this.reason.trim();
    this.service.setMerchantStatus(this.merchant.id, { status: this.target, reason: reason || null, force })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: reply => {
          this.busy = false;
          this.saved.emit(reply);
        },
        error: err => {
          this.busy = false;
          if (!force && lpErrorCode(err) === LFEEN_PAY_ERRORS.documentsNotAccepted) {
            this.missing = this.merchant.missingAcceptedDocuments ?? [];
            this.forceAck = false;
            this.step = 'force';
            return;
          }
          this.error = this.message(err);
        },
      });
  }

  back(): void {
    if (this.busy) return;
    this.step = 'form';
    this.error = null;
  }

  private message(err: unknown): string {
    if (isUncertainWrite(err)) return this.translate.instant('d3.lfeenPayments.errors.uncertain');
    const key = lpErrorKey(err, 'merchant');
    if (key) return this.translate.instant(key);
    return transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
  }

  /** Cancel / ✕: a deliberate choice, closes right away. */
  close(): void {
    if (this.busy) return;
    this.closed.emit();
  }

  /** A status other than the one it opened with, a reason typed, or the force step reached. */
  get isDirty(): boolean {
    return this.target !== this.initialTarget || !!this.reason.trim() || this.step === 'force';
  }

  /**
   * Esc / backdrop: never mid-request; asks "leave without saving?" first when something was
   * changed (BUG-4389, as BUG-4246). While that confirm is open its own Esc closes only the confirm.
   */
  @HostListener('document:keydown.escape')
  dismiss(): void {
    if (this.busy || this.confirmingLeave) return;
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
