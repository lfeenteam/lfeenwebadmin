import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { ToastrService } from 'ngx-toastr';
import { format } from 'date-fns';
import { guardDialogDismiss, textChanged } from 'src/app/utils/guard-dialog-dismiss.util';
import { parseApiUtc } from 'src/app/utils/date-format.util';
import {
  CATEGORIES_REQUIRING_REASON,
  CATEGORY_FORCED_DIRECTION,
  WALLET_MAX_ATTACHMENTS,
  WalletCategory,
  WalletCategoryValue,
  WalletDirection,
  isPendingApproval,
} from '../../interfaces/wallet.model';
import { resolveWalletError } from '../../interfaces/wallet-error.util';
import { WalletService } from '../../services/wallet.service';
import { WalletFilePickerComponent } from '../wallet-file-picker/wallet-file-picker.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { NumericInputDirective } from '../../../../directives/numeric-input.directive';

export interface WalletAdjustDialogData {
  merchantAccountId: string;
  currentBalance: number;
  currencyIconSrc: string;
  isTextCurrency: boolean;
  categories: WalletCategory[];
  /** Set when correcting an existing manual entry instead of making a fresh adjustment. */
  correction?: { entryId: string; signedAmount: number; createdAtUtc: string };
}

/**
 * `undefined` = cancelled without an adjustment being recorded.
 * `pending` = above the threshold: nothing changed yet, it waits for a second admin.
 */
export type WalletAdjustDialogResult = { newBalance: number } | { pending: true } | undefined;

type DialogStep = 'form' | 'confirm' | 'success' | 'pending';

const REASON_MAX = 2000;
const round2 = (value: number): number => Math.round(value * 100) / 100;
/** The ledger columns are decimal(18,2) — a third decimal would be rounded differently server side. */
const hasMoreThan2Decimals = (value: number): boolean => Math.abs(value * 100 - Math.round(value * 100)) > 1e-6;

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Fallback for non-secure contexts (plain http), where randomUUID is unavailable.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

@Component({
  selector: 'app-wallet-adjust-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TranslateModule, TablerIconsModule, WalletFilePickerComponent, NumericInputDirective],
  templateUrl: './wallet-adjust-dialog.component.html',
  styleUrl: './wallet-adjust-dialog.component.scss'
})
export class WalletAdjustDialogComponent {
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private service = inject(WalletService);

  readonly reasonMax = REASON_MAX;
  readonly maxFiles = WALLET_MAX_ATTACHMENTS;

  step: DialogStep = 'form';
  submitting = false;

  direction: WalletDirection = 'Credit';
  category: WalletCategoryValue | null = null;
  amount: number | null = null;
  reason = '';
  files: File[] = [];
  /** Correction mode only: the original entry shouldn't have been made at all (correct amount = 0). */
  shouldNotExist = false;

  newBalance = 0;

  /** Kept while the payload stays the same, so a retry after a failed/cut-off request can't apply twice. */
  private idempotencyKey: string | null = null;
  private idempotencyFingerprint = '';

  constructor(
    public dialogRef: MatDialogRef<WalletAdjustDialogComponent, WalletAdjustDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: WalletAdjustDialogData
  ) {
    if (data.correction) {
      this.category = 'Correction';
      const date = parseApiUtc(data.correction.createdAtUtc);
      this.reason = this.translate.instant('d3.wallet.correct.reasonTemplate', {
        id: data.correction.entryId.slice(0, 8),
        date: date ? format(date, 'dd/MM/yyyy') : '-',
      });
    }

    this.initialReason = this.reason;
    // There's no server-side undo for an adjustment, so dismissing by backdrop/Esc
    // is only ever a cancel before submit — never a way to skip past a recorded result.
    // Before submit it asks first when something was entered (BUG-4246).
    guardDialogDismiss({ dialogRef, isDirty: () => this.isDirty, isBusy: () => this.submitting, close: () => this.close() });
  }

  private readonly initialReason: string;

  /** Entered but not recorded yet. After the result (success / pending) nothing can be lost. */
  private get isDirty(): boolean {
    if (this.step !== 'form' && this.step !== 'confirm') return false;
    return this.amount !== null
      || this.files.length > 0
      || this.shouldNotExist
      || this.direction !== 'Credit'
      || this.category !== (this.isCorrection ? 'Correction' : null)
      || textChanged(this.reason, this.initialReason);
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get isCorrection(): boolean {
    return !!this.data.correction;
  }

  get isCredit(): boolean {
    return this.signedAmount > 0;
  }

  categoryLabel(c: WalletCategory): string {
    return this.translate.currentLang === 'en' ? c.nameEn : c.nameAr;
  }

  get categoryHintKey(): string | null {
    return this.category ? `d3.wallet.categoryHints.${this.category}` : null;
  }

  /** A category that dictates the sign locks the toggle; Correction/Other leave it free. */
  get forcedDirection(): WalletDirection | undefined {
    return this.category && !this.isCorrection ? CATEGORY_FORCED_DIRECTION[this.category] : undefined;
  }

  onCategoryChange(): void {
    if (this.forcedDirection) this.direction = this.forcedDirection;
  }

  setDirection(direction: WalletDirection): void {
    if (this.submitting || this.forcedDirection) return;
    this.direction = direction;
  }

  get reasonRequired(): boolean {
    return !!this.category && CATEGORIES_REQUIRING_REASON.includes(this.category);
  }

  /** Signed amount of the original entry (correction mode). */
  get originalSigned(): number {
    return this.data.correction?.signedAmount ?? 0;
  }

  /** What the admin typed, with the sign from the toggle. In correction mode: the amount the entry should have had. */
  private get typedSigned(): number {
    // The toggle alone decides the sign — a negative typed value never flips a Credit into a debit (BUG-3846).
    const magnitude = round2(Math.abs(this.amount ?? 0));
    return this.direction === 'Debit' ? -magnitude : magnitude;
  }

  /** The signed amount actually sent to the API. */
  get signedAmount(): number {
    if (!this.isCorrection) return this.typedSigned;
    const correct = this.shouldNotExist ? 0 : this.typedSigned;
    return round2(correct - this.originalSigned);
  }

  get hasAmountInput(): boolean {
    return this.isCorrection ? (this.shouldNotExist || (this.amount ?? 0) > 0) : (this.amount ?? 0) > 0;
  }

  /** Correction mode: the typed "correct amount" equals what's already recorded. */
  get noChangeNeeded(): boolean {
    return this.isCorrection && this.hasAmountInput && this.signedAmount === 0;
  }

  /** Something was typed but it isn't above zero — say why Continue stays disabled (BUG-3846). */
  get amountNotPositive(): boolean {
    return !this.shouldNotExist && this.amount != null && this.amount <= 0;
  }

  get tooManyDecimals(): boolean {
    return !this.shouldNotExist && this.amount != null && hasMoreThan2Decimals(this.amount);
  }

  get exceedsBalance(): boolean {
    return this.signedAmount < 0 && round2(-this.signedAmount) > round2(this.data.currentBalance);
  }

  get canContinue(): boolean {
    const reason = this.reason.trim();
    return !this.submitting
      && !!this.category
      && this.hasAmountInput
      && this.signedAmount !== 0
      && !this.tooManyDecimals
      && !this.exceedsBalance
      && reason.length <= REASON_MAX
      && (!this.reasonRequired || !!reason);
  }

  get estimatedNewBalance(): number {
    return round2(this.data.currentBalance + this.signedAmount);
  }

  goToConfirm(): void {
    if (!this.canContinue) return;
    this.step = 'confirm';
  }

  backToForm(): void {
    if (this.submitting) return;
    this.step = 'form';
  }

  fmt(value: number): string {
    return Math.abs(value).toLocaleString(appLocale(this.translate.currentLang), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  get selectedCategoryLabel(): string {
    const c = this.data.categories.find(x => x.value === this.category);
    return c ? this.categoryLabel(c) : '';
  }

  /** Same key for the same payload; any change to what's sent gets a fresh key. */
  private keyFor(reason: string): string {
    const fingerprint = JSON.stringify([
      this.data.merchantAccountId,
      this.signedAmount,
      this.category,
      reason,
      this.files.map(f => `${f.name}:${f.size}:${f.lastModified}`),
    ]);
    if (!this.idempotencyKey || fingerprint !== this.idempotencyFingerprint) {
      this.idempotencyKey = newIdempotencyKey();
      this.idempotencyFingerprint = fingerprint;
    }
    return this.idempotencyKey;
  }

  // Never auto-retried. A manual retry of the same payload reuses the idempotency key,
  // so the server applies it at most once even if the first request did go through.
  confirm(): void {
    if (this.submitting || !this.category || this.signedAmount === 0) return;
    this.submitting = true;
    const reason = this.reason.trim();
    this.service.adjust(this.data.merchantAccountId, {
      amount: this.signedAmount,
      category: this.category,
      reason: reason || undefined,
      files: this.files,
      idempotencyKey: this.keyFor(reason),
    }).subscribe({
      next: res => {
        this.submitting = false;
        if (isPendingApproval(res)) {
          this.step = 'pending';
          return;
        }
        this.newBalance = res.newBalance ?? this.estimatedNewBalance;
        this.step = 'success';
      },
      error: err => {
        this.submitting = false;
        this.toastr.error(resolveWalletError(err, this.translate));
        this.step = 'form';
      },
    });
  }

  close(): void {
    if (this.submitting) return;
    if (this.step === 'success' || this.step === 'pending') return this.finish();
    this.dialogRef.close(undefined);
  }

  finish(): void {
    this.dialogRef.close(this.step === 'pending' ? { pending: true } : { newBalance: this.newBalance });
  }
}
