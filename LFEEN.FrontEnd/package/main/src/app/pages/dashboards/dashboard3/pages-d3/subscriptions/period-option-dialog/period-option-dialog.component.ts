import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { PeriodOptionDiscountType, SubscriptionPeriodOption, SubscriptionTier } from '../interfaces/subscription.model';
import { STALE_DIALOG_RESULT, atLengthLimit, isCatalogConflict, resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { ToastrService } from 'ngx-toastr';
import { appLocale } from 'src/app/utils/locale-format.util';
import { hasAtMostDecimals } from '../../../utils/number-validators';
import { NumericInputDirective } from '../../../directives/numeric-input.directive';
import { FieldErrorDirective } from '../../../directives/field-error.directive';
import { guardDialogDismiss, valueSnapshot } from 'src/app/utils/guard-dialog-dismiss.util';

/** NameAr/NameEn are nvarchar(100) on SubscriptionServicePeriodOption. */
const NAME_MAX = 100;
/** Price and DiscountValue are decimal(18,2): more places would be rounded silently. */
const MAX_DECIMALS = 2;
/**
 * Mirrors the core cap on DurationInDays (Create/Update period option validators). Without it a
 * typo like 3650000 is saved and activation's AddDays throws after the merchant pays (BUG-3909).
 */
export const DURATION_MAX_DAYS = 3650;

export interface PeriodOptionDialogData {
  subscriptionServiceId: number;
  /** Active tiers; the tier is only chosen on create — an edit keeps the option's own tier. */
  tiers: SubscriptionTier[];
  /** null = add a new option. */
  option: SubscriptionPeriodOption | null;
  /** Used as the default order of a new option. */
  nextDisplayOrder: number;
}

/**
 * Whole-number rounding with an exact .5 going to the even neighbour, like .NET's
 * Math.Round(decimal, 0). The tolerance absorbs float noise (e.g. 12.499999999 for 12.5).
 */
function roundHalfToEven(x: number): number {
  const floor = Math.floor(x);
  if (Math.abs(x - floor - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(x);
}

/** Quick picks for the duration; the API only stores the day count. */
interface DurationPreset {
  days: number;
  nameAr: string;
  nameEn: string;
}

const PRESETS: DurationPreset[] = [
  { days: 30, nameAr: 'شهر واحد', nameEn: '1 Month' },
  { days: 90, nameAr: '3 شهور', nameEn: '3 Months' },
  { days: 180, nameAr: '6 شهور', nameEn: '6 Months' },
  { days: 365, nameAr: '12 شهر', nameEn: '12 Months' },
];

/**
 * One Package-style period option: a duration in days, its display names and a flat price.
 * Create = POST /period-options. Edit = PUT /period-options/{id}, which closes that row and
 * opens a new one, so merchants already on it keep the price they bought.
 */
@Component({
  selector: 'app-period-option-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TranslateModule, TablerIconsModule, NumericInputDirective, FieldErrorDirective],
  templateUrl: './period-option-dialog.component.html',
  styleUrls: [
    '../subscription-discount-codes/create-discount-code-dialog/create-discount-code-dialog.component.scss',
    './period-option-dialog.component.scss',
  ],
})
export class PeriodOptionDialogComponent {
  private translate = inject(TranslateService);
  private service = inject(SubscriptionsService);
  private toastr = inject(ToastrService);

  readonly presets = PRESETS;
  readonly nameMax = NAME_MAX;
  readonly durationMax = DURATION_MAX_DAYS;
  readonly atLimit = atLengthLimit;
  readonly isEdit: boolean;

  /** 'default' rather than null: mat-select renders a null value as an empty field. */
  tierSelection: number | 'default' = 'default';
  durationInDays: number | null;
  nameAr: string;
  nameEn: string;
  /** The amount charged — after the discount. */
  price: number | null;
  displayOrder: number | null;
  /** 'none' rather than null so the segmented control has a value to mark. */
  discountType: PeriodOptionDiscountType | 'none';
  discountValue: number | null;

  submitting = false;
  serverError = '';

  constructor(
    public dialogRef: MatDialogRef<PeriodOptionDialogComponent, boolean | typeof STALE_DIALOG_RESULT>,
    @Inject(MAT_DIALOG_DATA) public data: PeriodOptionDialogData,
  ) {
    const o = data.option;
    this.isEdit = !!o;
    this.durationInDays = o?.durationInDays ?? null;
    this.nameAr = o?.nameAr ?? '';
    this.nameEn = o?.nameEn ?? '';
    this.price = o?.price ?? null;
    this.displayOrder = o?.displayOrder ?? data.nextDisplayOrder;
    const hasDiscount = (o?.discountType === 'Percentage' || o?.discountType === 'FixedAmount') && o.discountValue != null;
    this.discountType = hasDiscount ? o!.discountType! : 'none';
    this.discountValue = hasDiscount ? o!.discountValue! : null;
    // Esc / backdrop ask first when something was changed; never mid-save (BUG-4389).
    this.initialSnapshot = this.formSnapshot();
    guardDialogDismiss({ dialogRef, isDirty: () => this.formSnapshot() !== this.initialSnapshot, isBusy: () => this.submitting, close: () => this.close() });
  }

  /** What the form opened with — an edit left unchanged closes without asking. */
  private readonly initialSnapshot: string;

  private formSnapshot(): string {
    return valueSnapshot({
      tier: this.tierSelection, days: this.durationInDays, nameAr: this.nameAr, nameEn: this.nameEn, price: this.price,
      displayOrder: this.displayOrder, discountType: this.discountType, discountValue: this.discountValue,
    });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.translate.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  tierName(t: SubscriptionTier): string {
    return (this.translate.currentLang === 'en' ? t.nameEn : t.nameAr) || t.key;
  }

  presetLabel(p: DurationPreset): string {
    return this.translate.currentLang === 'en' ? p.nameEn : p.nameAr;
  }

  /**
   * Fills the day count, and each name too while it's still empty or a preset's — checked
   * per name, so a filled-in Arabic name doesn't stop the English one from following.
   */
  applyPreset(p: DurationPreset): void {
    this.durationInDays = p.days;
    if (!this.nameAr.trim() || PRESETS.some(x => x.nameAr === this.nameAr)) this.nameAr = p.nameAr;
    if (!this.nameEn.trim() || PRESETS.some(x => x.nameEn === this.nameEn)) this.nameEn = p.nameEn;
  }

  // ── Validation (mirrors SUBSCRIPTION_PERIOD_OPTION_*) ──
  /** Translation key of the duration's error, or null. */
  get durationError(): string | null {
    const d = this.durationInDays;
    if (d === null) return null;
    if (!(Number.isInteger(d) && d > 0)) return 'd3.periodOption.errors.duration';
    if (d > DURATION_MAX_DAYS) return 'd3.periodOption.errors.durationMax';
    return null;
  }

  /** Translation key of the price's error, or null. */
  get priceError(): string | null {
    if (this.price === null) return null;
    if (!(this.price > 0)) return 'd3.periodOption.errors.price';
    if (!hasAtMostDecimals(this.price, MAX_DECIMALS)) return 'd3.periodOption.errors.priceDecimals';
    return null;
  }

  /** maxlength stops typing past the limit; this also covers a value set some other way. */
  private nameOk(name: string): boolean {
    const n = name.trim();
    return !!n && n.length <= NAME_MAX;
  }

  get displayOrderError(): boolean {
    const o = this.displayOrder;
    return o !== null && !(Number.isInteger(o) && o >= 0);
  }

  // ── Discount (mirrors SUBSCRIPTION_PERIOD_OPTION_INVALID_DISCOUNT: value > 0, percent < 100) ──
  get hasDiscount(): boolean {
    return this.discountType !== 'none';
  }

  get isPercentDiscount(): boolean {
    return this.discountType === 'Percentage';
  }

  setDiscountType(type: PeriodOptionDiscountType | 'none'): void {
    if (this.discountType === type) return;
    this.discountType = type;
    // A percent and an amount aren't interchangeable, so switching starts the value over.
    this.discountValue = null;
  }

  /** Translation key of the discount value's error, or null. */
  get discountError(): string | null {
    if (!this.hasDiscount || this.discountValue === null) return null;
    const v = this.discountValue;
    if (!(v > 0)) return 'd3.periodOption.errors.discountValue';
    if (this.isPercentDiscount && v >= 100) return 'd3.periodOption.errors.discountPercentMax';
    if (!hasAtMostDecimals(v, MAX_DECIMALS)) return 'd3.periodOption.errors.discountDecimals';
    return null;
  }

  /**
   * The struck-through price the merchant will see — a preview of what the server computes
   * from the charged price: percent → price ÷ (1 − v/100), fixed amount → price + v.
   */
  get originalPricePreview(): number | null {
    if (!this.hasDiscount || this.discountError || this.discountValue === null) return null;
    if (this.price === null || this.priceError) return null;
    const original = this.isPercentDiscount
      ? this.price / (1 - this.discountValue / 100)
      : this.price + this.discountValue;
    return Math.round(original * 100) / 100;
  }

  /**
   * The saving as a percent of the original price, for the preview line. Rounded the way the
   * server rounds the discountPercent it saves and shows on the card — a whole number, an exact
   * .5 going to the even one (.NET Math.Round's default) — so both read the same (BUG-4341).
   */
  get discountPercentPreview(): number | null {
    const original = this.originalPricePreview;
    if (original === null || this.price === null || !(original > 0)) return null;
    return roundHalfToEven((original - this.price) / original * 100);
  }

  fmt(n: number): string {
    return n.toLocaleString(appLocale(this.translate.currentLang), { maximumFractionDigits: 2 });
  }

  get canSubmit(): boolean {
    return !this.submitting
      && this.durationInDays !== null && !this.durationError
      && this.price !== null && !this.priceError
      && this.displayOrder !== null && !this.displayOrderError
      && (!this.hasDiscount || (this.discountValue !== null && !this.discountError))
      && this.nameOk(this.nameAr) && this.nameOk(this.nameEn);
  }

  submit(): void {
    if (!this.canSubmit || this.durationInDays === null || this.price === null || this.displayOrder === null) return;
    this.submitting = true;
    this.serverError = '';

    const fields = {
      durationInDays: this.durationInDays,
      nameAr: this.nameAr.trim(),
      nameEn: this.nameEn.trim(),
      price: this.price,
      displayOrder: this.displayOrder,
      // Always sent, so an edit (which supersedes the row) keeps — or clears — the discount.
      discountType: this.discountType === 'none' ? null : this.discountType,
      discountValue: this.discountType === 'none' ? null : this.discountValue,
    };
    const option = this.data.option;
    const request$ = option
      ? this.service.updatePeriodOption(option.id, {
          ...fields,
          currencyCode: option.currencyCode,
          // The version the list loaded: refused (409) if someone else edited the option since (BUG-3697).
          ...(option.rowVersion ? { expectedRowVersion: option.rowVersion } : {}),
        })
      : this.service.createPeriodOption({
          ...fields,
          subscriptionServiceId: this.data.subscriptionServiceId,
          subscriptionServiceTierId: this.tierSelection === 'default' ? null : this.tierSelection,
          // The guide calls it optional, but the API rejects the request without it.
          currencyCode: 'SAR',
        });

    request$.subscribe({
      next: () => {
        this.submitting = false;
        this.dialogRef.close(true);
      },
      error: err => {
        this.submitting = false;
        if (option && isCatalogConflict(err)) {
          // The option changed since the list loaded: nothing was written. Show the server's message and
          // close, so the page reloads the list (with the current rowVersion) before another edit.
          this.toastr.warning(resolveSubscriptionError(err, this.translate));
          this.dialogRef.close(STALE_DIALOG_RESULT);
          return;
        }
        this.serverError = resolveSubscriptionError(err, this.translate);
      },
    });
  }

  close(): void {
    if (this.submitting) return;
    this.dialogRef.close();
  }
}
