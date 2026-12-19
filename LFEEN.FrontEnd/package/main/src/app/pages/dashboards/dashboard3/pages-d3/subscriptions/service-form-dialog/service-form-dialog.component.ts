import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import {
  SubscriptionBillingModel,
  SubscriptionCatalogItem,
} from '../interfaces/subscription.model';
import { SUBSCRIPTION_CATEGORY_KEYS, categoryKeyFromLabel, serviceVisual } from '../interfaces/service-visual.util';
import { buildCatalogUpdate } from '../interfaces/catalog-update.util';
import { STALE_DIALOG_RESULT, atLengthLimit, isCatalogConflict, isCategoryValidationError, resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { ToastrService } from 'ngx-toastr';
import { BillingFormValue, billingFieldsError, billingRequestFields } from '../interfaces/billing-fields.util';
import { BillingFieldsComponent } from '../billing-fields/billing-fields.component';
import { NumericInputDirective } from '../../../directives/numeric-input.directive';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';
import { guardDialogDismiss, valueSnapshot } from 'src/app/utils/guard-dialog-dismiss.util';

/** `create` = POST /catalog, billing setup included. `edit` = PUT /catalog/{id} for the
 *  descriptive fields only — state and billing stay on the service settings page. */
export type ServiceFormDialogData =
  | { mode: 'create' }
  | { mode: 'edit'; item: SubscriptionCatalogItem };

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const KEY_MAX = 50;
const URL_PATTERN = /^https?:\/\/\S+$/i;
/** BUG-4037: the backend's limits — SubscriptionService.LogoUrl is nvarchar(500); names 200, descriptions 1000. */
export const SERVICE_FORM_LIMITS = { logoMax: 500, nameMax: 200, descriptionMax: 1000 } as const;

@Component({
  selector: 'app-service-form-dialog',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, FormsModule, MaterialModule, TranslateModule, AppPluralPipe, TablerIconsModule, BillingFieldsComponent, NumericInputDirective],
  templateUrl: './service-form-dialog.component.html',
  styleUrls: [
    '../subscription-discount-codes/create-discount-code-dialog/create-discount-code-dialog.component.scss',
    './service-form-dialog.component.scss',
    './service-form-dialog-layout.scss',
  ],
})
export class ServiceFormDialogComponent {
  private translate = inject(TranslateService);
  private service = inject(SubscriptionsService);
  private toastr = inject(ToastrService);

  readonly categories = SUBSCRIPTION_CATEGORY_KEYS;
  readonly billingModels: SubscriptionBillingModel[] = ['Paid', 'Free', 'BuiltIn'];
  readonly keyMax = KEY_MAX;
  readonly limits = SERVICE_FORM_LIMITS;
  readonly atLimit = atLengthLimit;

  key = '';
  nameAr = '';
  nameEn = '';
  descriptionAr = '';
  descriptionEn = '';
  category: string | null = null;
  logoUrl = '';
  isAvailable = false;
  displayOrder: number | null = null;

  /** Create only — on edit, billing is changed from the service settings page. */
  billing: BillingFormValue = {
    billingModel: 'Paid',
    billingStyle: null,
    hasSetupFee: false,
    setupFeePrice: null,
    hasTrial: false,
    trialDurationDays: null,
    trialTransactionCount: null,
  };

  submitting = false;
  serverError = '';
  /** BUG-4347: the server refused the chosen category on create — shown on the field until another is picked. */
  categoryRejected = false;

  constructor(
    public dialogRef: MatDialogRef<ServiceFormDialogComponent, SubscriptionCatalogItem | typeof STALE_DIALOG_RESULT>,
    @Inject(MAT_DIALOG_DATA) public data: ServiceFormDialogData,
  ) {
    if (data.mode === 'edit') {
      const item = data.item;
      this.key = item.key;
      this.nameAr = item.nameAr;
      this.nameEn = item.nameEn;
      this.descriptionAr = item.descriptionAr ?? '';
      this.descriptionEn = item.descriptionEn ?? '';
      this.category = categoryKeyFromLabel(item.categoryLabel);
      this.logoUrl = item.logoUrl ?? '';
      this.displayOrder = item.displayOrder;
    }
    // Esc / backdrop ask first when something was changed; never mid-save (BUG-4389).
    this.initialSnapshot = this.formSnapshot();
    guardDialogDismiss({ dialogRef, isDirty: () => this.formSnapshot() !== this.initialSnapshot, isBusy: () => this.submitting, close: () => this.close() });
  }

  /** What the form opened with — an edit left unchanged closes without asking. */
  private readonly initialSnapshot: string;

  private formSnapshot(): string {
    return valueSnapshot({
      key: this.key, nameAr: this.nameAr, nameEn: this.nameEn, descriptionAr: this.descriptionAr,
      descriptionEn: this.descriptionEn, category: this.category, logoUrl: this.logoUrl,
      isAvailable: this.isAvailable, displayOrder: this.displayOrder, billing: this.billing,
    });
  }

  get isEdit(): boolean {
    return this.data.mode === 'edit';
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** The category the backend sent couldn't be matched to a known key — keep it rather than overwrite it. */
  get unknownCategoryLabel(): string | null {
    if (this.data.mode !== 'edit' || this.category) return null;
    return this.data.item.categoryLabel || null;
  }

  // ── Validation (mirrors the backend so the form says what's wrong first) ──
  get keyError(): string | null {
    if (this.isEdit) return null;
    const key = this.key.trim();
    if (!key) return null;
    return key.length > KEY_MAX || !KEY_PATTERN.test(key) ? 'd3.serviceForm.errors.key' : null;
  }

  get logoError(): boolean {
    return !!this.logoErrorKey;
  }

  /** Translation key for what's wrong with the logo URL, or null when it's empty / valid. */
  get logoErrorKey(): string | null {
    const url = this.logoUrl.trim();
    if (!url) return null;
    if (url.length > SERVICE_FORM_LIMITS.logoMax) return 'd3.serviceForm.errors.logoTooLong';
    return URL_PATTERN.test(url) ? null : 'd3.serviceForm.errors.logo';
  }

  get displayOrderInvalid(): boolean {
    return this.isEdit && (this.displayOrder === null || !Number.isInteger(this.displayOrder) || this.displayOrder < 0);
  }

  /**
   * BUG-3669: both names filled and within nvarchar(200). maxlength stops typing past the limit;
   * this also covers a value set some other way, so an over-long name never reaches the API.
   */
  get namesOk(): boolean {
    const fits = (v: string | null | undefined) => {
      const t = (v ?? '').trim();
      return !!t && t.length <= SERVICE_FORM_LIMITS.nameMax;
    };
    return fits(this.nameAr) && fits(this.nameEn);
  }

  /** BUG-3669: descriptions are optional but limited to nvarchar(1000). */
  get descriptionsOk(): boolean {
    const fits = (v: string | null | undefined) => (v ?? '').trim().length <= SERVICE_FORM_LIMITS.descriptionMax;
    return fits(this.descriptionAr) && fits(this.descriptionEn);
  }

  /**
   * BUG-4347: POST /catalog needs a category (CreateSubscriptionServiceCommand.Category is a
   * non-nullable enum) — null came back as 400 «Invalid value.». Create only: on edit an empty or
   * unknown category is resent as loaded (buildCatalogUpdate), so it never blocks saving.
   */
  get categoryOk(): boolean {
    return this.isEdit || (!!this.category && !this.categoryRejected);
  }

  get canSubmit(): boolean {
    return !this.submitting
      && this.namesOk && this.descriptionsOk
      && (this.isEdit || (this.categoryOk && !!this.key.trim() && !this.keyError && !billingFieldsError(this.billing)))
      && !this.logoError && !this.displayOrderInvalid;
  }

  // ── Layout helpers (display only) ──

  get isEn(): boolean {
    return this.translate.currentLang === 'en';
  }

  categoryIcon(key: string): string {
    return serviceVisual(null, key).icon;
  }

  pickCategory(key: string): void {
    if (this.submitting) return;
    if (key !== this.category) this.categoryRejected = false;
    this.category = key;
  }

  /** The card icon the catalog will use (known key first, then the category). */
  get previewIcon(): string {
    return serviceVisual(this.key.trim() || null, this.category ?? this.unknownCategoryLabel).icon;
  }

  get previewName(): string {
    return (this.isEn ? this.nameEn : this.nameAr).trim();
  }

  get previewDesc(): string {
    return (this.isEn ? this.descriptionEn : this.descriptionAr).trim();
  }

  get previewCategory(): string {
    return this.category ? this.categoryLabel(this.category) : (this.unknownCategoryLabel ?? '');
  }

  get previewLogo(): string | null {
    const url = this.logoUrl.trim();
    return url && !this.logoError && !this.brokenPreviewLogo ? url : null;
  }

  brokenPreviewLogo = false;

  /** What still blocks saving, in the same order as canSubmit checks it. */
  get checks(): { ok: boolean; labelKey: string }[] {
    const list = [{ ok: this.namesOk && this.descriptionsOk, labelKey: 'd3.serviceForm.layout.checkNames' }];
    if (!this.isEdit) {
      list.push({ ok: this.categoryOk, labelKey: 'd3.serviceForm.layout.checkCategory' });
      list.push({ ok: !!this.key.trim() && !this.keyError, labelKey: 'd3.serviceForm.layout.checkKey' });
      list.push({ ok: !billingFieldsError(this.billing), labelKey: 'd3.serviceForm.layout.checkBilling' });
    } else {
      list.push({ ok: !this.displayOrderInvalid, labelKey: 'd3.serviceForm.layout.checkOrder' });
    }
    list.push({ ok: !this.logoError, labelKey: 'd3.serviceForm.layout.checkLogo' });
    return list;
  }

  get missingCount(): number {
    return this.checks.filter(c => !c.ok).length;
  }

  categoryLabel(key: string): string {
    const k = `d3.subscriptionCategories.${key}`;
    const t = this.translate.instant(k);
    return t === k ? key : t;
  }

  submit(): void {
    if (!this.canSubmit) return;
    this.submitting = true;
    this.serverError = '';

    const text = (v: string) => v.trim() || null;
    const request$ = this.data.mode === 'edit'
      ? this.service.updateCatalogItem(this.data.item.id, buildCatalogUpdate(this.data.item, {
          nameAr: this.nameAr.trim(),
          nameEn: this.nameEn.trim(),
          descriptionAr: text(this.descriptionAr),
          descriptionEn: text(this.descriptionEn),
          // An unmatched category is left to buildCatalogUpdate, which resends what the API returned.
          ...(this.category ? { category: this.category } : {}),
          logoUrl: text(this.logoUrl),
          displayOrder: this.displayOrder ?? this.data.item.displayOrder,
        }))
      : this.service.createCatalogItem({
          key: this.key.trim(),
          nameAr: this.nameAr.trim(),
          nameEn: this.nameEn.trim(),
          descriptionAr: text(this.descriptionAr),
          descriptionEn: text(this.descriptionEn),
          category: this.category,
          logoUrl: text(this.logoUrl),
          isAvailable: this.isAvailable,
          billingModel: this.billing.billingModel,
          ...billingRequestFields(this.billing),
        });

    request$.subscribe({
      next: saved => {
        this.submitting = false;
        this.dialogRef.close(saved);
      },
      error: err => {
        this.submitting = false;
        if (this.data.mode === 'edit' && isCatalogConflict(err)) {
          // Someone else saved this service since the page loaded: nothing was written. Show the server's
          // message and close, so the page reloads the service (and its rowVersion) first (BUG-3697).
          this.toastr.warning(resolveSubscriptionError(err, this.translate));
          this.dialogRef.close(STALE_DIALOG_RESULT);
          return;
        }
        if (this.data.mode === 'create' && isCategoryValidationError(err)) {
          // BUG-4347: point at the category field — the edit wording («…من تعديل البيانات») doesn't fit here.
          this.categoryRejected = true;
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
