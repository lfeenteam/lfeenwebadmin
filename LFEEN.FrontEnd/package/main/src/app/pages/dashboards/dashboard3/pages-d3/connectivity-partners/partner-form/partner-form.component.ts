import { Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { ConnectivityService } from '../../../services/connectivity.service';
import {
  ConnectivityPartner,
  PARTNER_CODE_PATTERN,
  PARTNER_LIMITS,
  PARTNER_SCOPES,
  PartnerBody,
  SENSITIVE_SCOPE,
} from '../../../interfaces/connectivity.model';
import { connectErrorMessage, readConnectError } from '../connectivity.util';
import { FieldErrorDirective } from '../../../directives/field-error.directive';
import { scrollToFirstError } from 'src/app/utils/scroll-to-error.util';

/** A field shown in red: a client-side error, a server field error, or the taken code. */
const INVALID_FIELD = '.da-input.invalid';

type TextField = 'name' | 'nameAr' | 'description' | 'descriptionAr' | 'contactEmail' | 'websiteUrl' | 'logoUrl' | 'webhookUrl';
type FormField = 'code' | TextField;
const TEXT_FIELDS: TextField[] = ['name', 'nameAr', 'description', 'descriptionAr', 'contactEmail', 'websiteUrl', 'logoUrl', 'webhookUrl'];

/** Empty is fine; otherwise an absolute https:// link. */
function httpsUrl(control: AbstractControl): ValidationErrors | null {
  const v = String(control.value ?? '').trim();
  if (!v) return null;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' && !!url.hostname ? null : { https: true };
  } catch {
    return { https: true };
  }
}

/**
 * Spaces only count as empty: the value is trimmed before it is sent, so "   " would go out as
 * name:"" (and on edit, "" clears the name on the server). Same error key as Validators.required,
 * so the field shows the usual "required" message (BUG-3945).
 */
function notBlank(control: AbstractControl): ValidationErrors | null {
  const v = control.value;
  return typeof v === 'string' && v.length > 0 && !v.trim() ? { required: true } : null;
}

@Component({
  selector: 'app-partner-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, TablerIconsModule, TranslateModule, DashboardLoadingComponent, DashboardEmptyComponent, FieldErrorDirective],
  templateUrl: './partner-form.component.html',
  styleUrl: './partner-form.component.scss'
})
export class PartnerFormComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(ConnectivityService);
  private readonly host: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly injector = inject(Injector);

  readonly limits = PARTNER_LIMITS;
  readonly scopes = PARTNER_SCOPES;
  readonly sensitiveScope = SENSITIVE_SCOPE;

  lang = this.translate.currentLang || 'ar';
  partnerId: string | null = null;
  partner: ConnectivityPartner | null = null;
  loading = false;
  loadError: string | null = null;
  saving = false;
  submitted = false;
  formError: string | null = null;
  codeTaken = false;
  /** Server field errors by (lower-cased) field name. */
  serverErrors: Record<string, string> = {};
  selectedScopes = new Set<string>();

  readonly form = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(PARTNER_CODE_PATTERN)]],
    name: ['', [Validators.required, notBlank, Validators.maxLength(PARTNER_LIMITS.name)]],
    nameAr: ['', [Validators.maxLength(PARTNER_LIMITS.name)]],
    description: ['', [Validators.maxLength(PARTNER_LIMITS.description)]],
    descriptionAr: ['', [Validators.maxLength(PARTNER_LIMITS.description)]],
    contactEmail: ['', [Validators.email, Validators.maxLength(PARTNER_LIMITS.email)]],
    websiteUrl: ['', [httpsUrl, Validators.maxLength(PARTNER_LIMITS.url)]],
    logoUrl: ['', [httpsUrl, Validators.maxLength(PARTNER_LIMITS.url)]],
    webhookUrl: ['', [httpsUrl, Validators.maxLength(PARTNER_LIMITS.url)]],
  });

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => { this.lang = e.lang; });
  }

  get isEdit(): boolean {
    return !!this.partnerId;
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.partnerId = this.route.snapshot.paramMap.get('id');
    if (this.partnerId) {
      // The code never changes after creation.
      this.form.controls.code.disable();
      this.load();
    }
  }

  load(): void {
    if (!this.partnerId) return;
    this.loading = true;
    this.loadError = null;
    this.service.getPartner(this.partnerId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.loading = false;
        if (!p) {
          this.loadError = this.translate.instant('d3.connect.errors.PARTNER_NOT_FOUND');
          return;
        }
        this.partner = p;
        this.form.patchValue({
          code: p.code,
          name: p.name ?? '',
          nameAr: p.nameAr ?? '',
          description: p.description ?? '',
          descriptionAr: p.descriptionAr ?? '',
          contactEmail: p.contactEmail ?? '',
          websiteUrl: p.websiteUrl ?? '',
          logoUrl: p.logoUrl ?? '',
          webhookUrl: p.webhookUrl ?? '',
        });
        this.selectedScopes = new Set(p.allowedScopes ?? []);
      },
      error: err => {
        this.loading = false;
        this.loadError = connectErrorMessage(readConnectError(err), this.translate);
      },
    });
  }

  toggleScope(scope: string, checked: boolean): void {
    const next = new Set(this.selectedScopes);
    if (checked) next.add(scope); else next.delete(scope);
    this.selectedScopes = next;
  }

  /** Unknown scopes the partner already holds (not in our list) — kept as they are. */
  get extraScopes(): string[] {
    return [...this.selectedScopes].filter(s => !(PARTNER_SCOPES as readonly string[]).includes(s));
  }

  showError(field: FormField): boolean {
    const c = this.form.controls[field];
    return (this.submitted || c.touched) && c.invalid;
  }

  errorText(field: FormField): string {
    const e = this.form.controls[field].errors ?? {};
    if (e['required']) return this.translate.instant('d3.connect.validation.required');
    if (e['pattern']) return this.translate.instant('d3.connect.validation.code');
    if (e['email']) return this.translate.instant('d3.connect.validation.email');
    if (e['https']) return this.translate.instant('d3.connect.validation.https');
    if (e['maxlength']) return this.translate.instant('d3.connect.validation.max', { max: e['maxlength'].requiredLength });
    return '';
  }

  /** Error id per field — the message element carries it, and the field points to it. */
  errorId(field: string): string {
    return `pf-${field}-err`;
  }

  /** The field's error message (client-side first, then the server's), or null. */
  fieldError(field: FormField): string | null {
    if (field === 'code' && this.codeTaken) return this.translate.instant('d3.connect.errors.PARTNER_CODE_TAKEN');
    if (this.showError(field)) return this.errorText(field) || this.translate.instant('d3.connect.validation.required');
    return this.serverError(field);
  }

  save(): void {
    if (this.saving) return;
    this.submitted = true;
    this.formError = null;
    this.codeTaken = false;
    this.serverErrors = {};
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.toastr.warning(this.translate.instant('d3.connect.validation.formInvalid'));
      this.revealFirstError();
      return;
    }

    const body = this.isEdit ? this.changedBody() : this.createBody();
    if (this.isEdit && !Object.keys(body).length) {
      this.toastr.info(this.translate.instant('d3.connect.toasts.noChanges'));
      return;
    }

    this.saving = true;
    const request = this.isEdit
      ? this.service.updatePartner(this.partnerId!, body)
      : this.service.createPartner(body);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.saving = false;
        this.toastr.success(this.translate.instant(this.isEdit ? 'd3.connect.toasts.partnerUpdated' : 'd3.connect.toasts.partnerCreated'));
        const id = p?.id ?? this.partnerId;
        if (id) this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners', id]);
        else this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners']);
      },
      error: err => {
        this.saving = false;
        const e = readConnectError(err);
        if (e.code === 'PARTNER_CODE_TAKEN') {
          this.codeTaken = true;
          this.revealFirstError();
          return;
        }
        for (const f of e.fieldErrors) {
          if (f.field) this.serverErrors[f.field.toLowerCase()] = f.message;
        }
        if (Object.keys(this.serverErrors).length) this.revealFirstError();
        // PARTNER_INVALID: its reason, in our own words (connectErrorMessage), under the form.
        this.formError = connectErrorMessage(e, this.translate);
      },
    });
  }

  cancel(): void {
    if (this.isEdit) this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners', this.partnerId]);
    else this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners']);
  }

  serverError(field: string): string | null {
    return this.serverErrors[field.toLowerCase()] ?? null;
  }

  /**
   * Brings the first red field into view and moves focus to it. The submit button sits at the
   * bottom, under the scopes card, while the required fields are at the top — without this the
   * click looks like it did nothing (BUG-3487). Scrolling goes through scrollToFirstError
   * (vertical axis of the right container only, BUG-2274), so the focus does not scroll again.
   */
  private revealFirstError(): void {
    scrollToFirstError(this.host, this.injector, INVALID_FIELD);
    afterNextRender(() => {
      this.host.querySelector<HTMLElement>(INVALID_FIELD)?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  private value(field: TextField): string {
    return String(this.form.controls[field].value ?? '').trim();
  }

  private createBody(): PartnerBody {
    const body: PartnerBody = {
      code: this.form.controls.code.value.trim(),
      name: this.value('name'),
      allowedScopes: [...this.selectedScopes],
    };
    for (const f of TEXT_FIELDS) {
      if (f === 'name') continue;
      const v = this.value(f);
      if (v) body[f] = v;
    }
    return body;
  }

  /** Only what changed (§2): a cleared field is sent as "" — that clears it on the server. */
  private changedBody(): PartnerBody {
    const p = this.partner!;
    const body: PartnerBody = {};
    for (const f of TEXT_FIELDS) {
      const v = this.value(f);
      if (v !== ((p[f] as string | null) ?? '').trim()) body[f] = v;
    }
    const before = [...(p.allowedScopes ?? [])].sort().join('|');
    const after = [...this.selectedScopes].sort().join('|');
    if (before !== after) body.allowedScopes = [...this.selectedScopes];
    return body;
  }
}
