import { ChangeDetectorRef, Component, DestroyRef, ElementRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { MatMenuModule } from '@angular/material/menu';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';
import { formatApiDateLocal } from 'src/app/utils/date-format.util';
import { SingleDateCalendarComponent } from '../../../all-bookings/components/single-date-calendar/single-date-calendar.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { toLatinDigits } from '../../../../utils/digits.util';
import {
  CHARGEBACK_REFERENCE_MAX,
  CHARGEBACK_STATUS_TONE,
  CHARGEBACK_TEXT_MAX,
  ChargebackOutcome,
  CreatePaymentChargebackRequest,
  PaymentChargeback
} from '../../interfaces/payment-chargeback.model';
import { ChargebackErrorField, resolveChargebackError } from '../../interfaces/chargeback-error.util';
import { paymentMethodKey } from '../../interfaces/settlement-labels.util';
import { PaymentChargebacksService } from '../../services/payment-chargebacks.service';

export type ChargebackDialogData =
  | { mode: 'create'; canExecute: boolean }
  | { mode: 'details'; chargeback: PaymentChargeback; canExecute: boolean; startResolve?: boolean };

/**
 * `changed` = something was recorded / resolved (or turned out stale) — reload the list.
 * `openPayoutId` = the admin asked to open the payout the chargeback was settled in.
 */
export interface ChargebackDialogResult {
  changed?: boolean;
  openPayoutId?: string;
}

type Step = 'create' | 'details' | 'resolve' | 'created' | 'resolved';

const EMPTY = '—';
/** At most two decimals, more than zero (guide §1.3). */
const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;
/** Create-form input for each field a server error can point at (BUG-3640). */
const FIELD_INPUT: Record<string, string> = {
  paymentNumber: '#cbd-payment',
  amount: '#cbd-amount',
  reference: '#cbd-ref'
};
const CREATE_SUBMIT = '.cbd-form button[type="submit"]';

/** Bank chargebacks (BUG-1485): record one, view one, resolve an open one. */
@Component({
  selector: 'app-chargeback-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, MatMenuModule, TranslateModule, TablerIconsModule, SingleDateCalendarComponent],
  templateUrl: './chargeback-dialog.component.html',
  styleUrl: './chargeback-dialog.component.scss'
})
export class ChargebackDialogComponent {
  private service = inject(PaymentChargebacksService);
  private translate = inject(TranslateService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private cdr = inject(ChangeDetectorRef);
  /** The dialog can be torn down (e.g. a route change) while a request is in flight — then nothing to focus. */
  private destroyed = false;
  readonly dialogRef = inject(MatDialogRef<ChargebackDialogComponent, ChargebackDialogResult>);
  readonly data = inject<ChargebackDialogData>(MAT_DIALOG_DATA);

  readonly referenceMax = CHARGEBACK_REFERENCE_MAX;
  readonly textMax = CHARGEBACK_TEXT_MAX;
  readonly emptyValue = EMPTY;

  step: Step;
  chargeback: PaymentChargeback | null;
  submitting = false;
  refreshing = false;
  private changed = false;

  /** Error shown in the dialog (translation key) and the field it belongs to. */
  errorKey: string | null = null;
  errorField: ChargebackErrorField = null;
  /** Fields the admin has left, so local validation shows only after a first try. */
  touched = new Set<string>();

  // ── Create form ──
  paymentNumber = '';
  amount = '';
  reference = '';
  reason = '';
  disputedAt = '';
  /** Today in Riyadh as 'YYYY-MM-DD' — a dispute can't be in the future. */
  readonly today = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // ── Resolve form ──
  outcome: ChargebackOutcome | null = null;
  note = '';

  constructor() {
    this.chargeback = this.data.mode === 'details' ? this.data.chargeback : null;
    this.step = this.data.mode === 'create' ? 'create' : (this.data.startResolve && this.canResolve ? 'resolve' : 'details');

    inject(DestroyRef).onDestroy(() => this.destroyed = true);
    // Esc / backdrop ask first when a create / resolve form has input; never mid-request (BUG-4246).
    guardDialogDismiss({
      dialogRef: this.dialogRef,
      isDirty: () => this.isDirty,
      isBusy: () => this.submitting,
      close: () => this.close(),
    });

    // The list row may be stale — show it at once, then refresh it from the server.
    if (this.chargeback) this.refresh();
  }

  /** Typed into the create or resolve form and not sent. Details / result steps hold nothing to lose. */
  private get isDirty(): boolean {
    if (this.step === 'create') {
      return [this.paymentNumber, this.amount, this.reference, this.reason].some(v => !!v.trim()) || !!this.disputedAt;
    }
    if (this.step === 'resolve') return !!this.outcome || !!this.note.trim();
    return false;
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** Opened straight on the resolve step (the list's "Resolve" button) — cancel closes the dialog. */
  get openedForResolve(): boolean {
    return this.data.mode === 'details' && !!this.data.startResolve;
  }

  get canResolve(): boolean {
    return this.data.canExecute && this.chargeback?.status === 'Open';
  }

  // ── Create ─────────────────────────────────────────────────

  get paymentNumberError(): string | null {
    return this.paymentNumber.trim() ? null : 'd3.chargebacks.form.paymentNumberRequired';
  }

  /**
   * The amount as the API reads it: Arabic-Indic/Persian digits → 0-9 and the decimal mark
   * «٫» or «,» → «.» (BUG-4032 — an Arabic keyboard types «١٥٠٫٥»). Nothing else is dropped,
   * so a sign, letters or a second mark still fail the pattern instead of being hidden.
   */
  private get normalizedAmount(): string {
    return toLatinDigits(this.amount).trim().replace(/٫/g, '.').replace(',', '.');
  }

  get amountError(): string | null {
    const raw = this.normalizedAmount;
    if (!raw) return 'd3.chargebacks.form.amountRequired';
    if (!AMOUNT_PATTERN.test(raw) || Number(raw) <= 0) return 'd3.chargebacks.form.amountInvalid';
    return null;
  }

  get referenceError(): string | null {
    const ref = this.reference.trim();
    if (!ref) return 'd3.chargebacks.errors.CHARGEBACK_REFERENCE_REQUIRED';
    if (ref.length > this.referenceMax) return 'd3.chargebacks.form.referenceTooLong';
    return null;
  }

  get reasonError(): string | null {
    return this.reason.trim().length > this.textMax ? 'd3.chargebacks.form.textTooLong' : null;
  }

  get createValid(): boolean {
    return !this.paymentNumberError && !this.amountError && !this.referenceError && !this.reasonError;
  }

  fieldError(field: 'paymentNumber' | 'amount' | 'reference' | 'reason'): string | null {
    if (this.errorField === field && this.errorKey) return this.errorKey;
    if (!this.touched.has(field)) return null;
    switch (field) {
      case 'paymentNumber': return this.paymentNumberError;
      case 'amount':        return this.amountError;
      case 'reference':     return this.referenceError;
      case 'reason':        return this.reasonError;
    }
  }

  touch(field: string): void {
    this.touched.add(field);
  }

  /** Editing a field the server refused clears that refusal. */
  edited(field: ChargebackErrorField): void {
    if (this.errorField === field) {
      this.errorKey = null;
      this.errorField = null;
    }
  }

  submitCreate(): void {
    ['paymentNumber', 'amount', 'reference', 'reason'].forEach(f => this.touched.add(f));
    // The button stays locked until the answer comes back — the server doesn't dedupe retries.
    if (!this.createValid || this.submitting) return;
    this.clearError();
    const body: CreatePaymentChargebackRequest = {
      paymentNumber: this.paymentNumber.trim(),
      amount: Number(this.normalizedAmount),
      reference: this.reference.trim()
    };
    if (this.reason.trim()) body.reason = this.reason.trim();
    if (this.disputedAt) body.disputedAtUtc = `${this.disputedAt}T00:00:00Z`;

    this.submitting = true;
    this.service.create(body).subscribe({
      next: created => {
        this.submitting = false;
        this.changed = true;
        this.chargeback = created;
        this.step = 'created';
      },
      error: err => {
        this.submitting = false;
        const field = this.showError(err);
        // BUG-3640: the disabled submit dropped focus to <body>; move it to the refused field,
        // or back to the submit button for a general error. The message itself is a role="alert".
        this.focusAfterRender(FIELD_INPUT[field ?? ''] ?? CREATE_SUBMIT, CREATE_SUBMIT);
      }
    });
  }

  // ── Resolve ────────────────────────────────────────────────

  startResolve(): void {
    if (!this.canResolve) return;
    this.clearError();
    this.outcome = null;
    this.note = '';
    this.step = 'resolve';
  }

  backToDetails(): void {
    if (this.submitting) return;
    this.clearError();
    this.step = 'details';
  }

  get noteError(): string | null {
    return this.note.trim().length > this.textMax ? 'd3.chargebacks.form.textTooLong' : null;
  }

  submitResolve(): void {
    if (!this.chargeback || !this.outcome || this.noteError || this.submitting) return;
    this.clearError();
    this.submitting = true;
    const note = this.note.trim();
    this.service.resolve(this.chargeback.id, { outcome: this.outcome, ...(note ? { note } : {}) }).subscribe({
      next: resolved => {
        this.submitting = false;
        this.changed = true;
        this.chargeback = resolved;
        this.step = 'resolved';
      },
      error: err => {
        this.submitting = false;
        this.showError(err);
        // BUG-3640: back to the confirm button; if a refresh moved to details, to the footer.
        this.focusAfterRender('.cbd-foot .cbd-btn--grow', '.cbd-foot .cbd-btn');
      }
    });
  }

  // ── Details ────────────────────────────────────────────────

  refresh(): void {
    if (!this.chargeback) return;
    this.refreshing = true;
    this.service.get(this.chargeback.id).subscribe({
      next: fresh => {
        this.refreshing = false;
        if (fresh?.id) this.chargeback = fresh;
        // Resolved meanwhile by another admin: the resolve step no longer applies.
        if (this.step === 'resolve' && !this.canResolve) this.step = 'details';
      },
      error: err => {
        this.refreshing = false;
        const view = resolveChargebackError(err);
        if (view.close) {
          this.changed = true;
          this.errorKey = view.key;
        }
      }
    });
  }

  openPayout(id: string | null): void {
    if (!id) return;
    this.dialogRef.close({ changed: this.changed, openPayoutId: id });
  }

  close(): void {
    if (this.submitting) return;
    this.dialogRef.close({ changed: this.changed });
  }

  // ── Display helpers ────────────────────────────────────────

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  /** The picked dispute day ('YYYY-MM-DD'), as the admin reads it. */
  get disputedAtLabel(): string {
    return this.disputedAt ? (formatApiDateLocal(this.disputedAt, this.currentLang, false) || this.disputedAt) : '';
  }

  pickDisputedAt(day: string): void {
    this.disputedAt = day;
  }

  clearDisputedAt(event: Event): void {
    event.stopPropagation();
    event.preventDefault();
    this.disputedAt = '';
  }

  /** Recorded / resolved through the API key (no admin) → "System". */
  adminName(name: string | null | undefined): string {
    return name?.trim() || this.translate.instant('d3.chargebacks.system');
  }



  statusTone(status: string | null | undefined): string {
    return CHARGEBACK_STATUS_TONE[status ?? ''] ?? 'mute';
  }

  statusLabel(status: string | null | undefined): string {
    return this.label('d3.chargebacks.status.', status);
  }

  settlementLabel(state: string | null | undefined): string {
    return this.label('d3.chargebacks.settlementState.', state);
  }

  methodLabel(method: string | null | undefined): string {
    const key = paymentMethodKey(method);
    return key ? this.translate.instant(key) : (method?.trim() || EMPTY);
  }

  fmtAmount(value: number | null | undefined): string {
    if (typeof value !== 'number') return EMPTY;
    return value.toLocaleString(appLocale(this.currentLang), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  fmtDate(value: string | null | undefined, withTime = true): string {
    return formatApiDateLocal(value ?? null, this.currentLang, withTime) || EMPTY;
  }

  private label(prefix: string, value: string | null | undefined): string {
    const v = (value ?? '').trim();
    if (!v) return EMPTY;
    const key = prefix + v;
    const text = this.translate.instant(key);
    return text === key ? v : text;
  }

  private clearError(): void {
    this.errorKey = null;
    this.errorField = null;
  }

  /** Shows the server's refusal; returns the field it belongs to (null = general). */
  private showError(err: unknown): ChargebackErrorField {
    const view = resolveChargebackError(err);
    this.errorKey = view.key;
    this.errorField = view.field;
    if (view.close) {
      this.changed = true;
      return view.field;
    }
    if (view.reload) {
      this.changed = true;
      this.refresh();
    }
    return view.field;
  }

  /**
   * Focuses the first selector that exists once the re-enabled controls have rendered.
   * A bare setTimeout raced the coalesced change detection (eventCoalescing) and sometimes
   * ran while the field was still disabled, so focus fell to <body> (BUG-3640 re-test, 404).
   * Render now instead; NgModel then re-enables its input in a Promise.then queued during this
   * render, so a Promise.then queued after it (same queue, FIFO) runs once every control is enabled.
   */
  private focusAfterRender(...selectors: string[]): void {
    if (this.destroyed) return;
    this.cdr.detectChanges();
    Promise.resolve().then(() => {
      if (this.destroyed) return;
      const root = this.host.nativeElement;
      for (const sel of selectors) {
        const el = root.querySelector<HTMLElement>(sel);
        if (el && !(el as HTMLButtonElement).disabled) { el.focus(); return; }
      }
    });
  }
}
