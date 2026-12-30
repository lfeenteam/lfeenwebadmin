import { Component, DestroyRef, HostListener, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { HasUnsavedChanges } from 'src/app/guards/unsaved-changes.guard';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import { DemoCampaignsService } from '../../../../services/demo-campaigns.service';
import { NumericInputDirective } from '../../../../directives/numeric-input.directive';
import { FieldErrorDirective } from '../../../../directives/field-error.directive';
import {
  DEMO_CAMPAIGN_KINDS,
  DEMO_CAMPAIGN_PLATFORMS,
  DEMO_LEAD_LIMITS,
  DemoCampaign
} from '../../../../interfaces/demo-lead.model';
import { readDemoError } from '../../demo-accounts.util';
import {
  CampaignFormErrors,
  CampaignFormValue,
  buildCampaignBody,
  campaignToForm,
  demoLeadErrorMessage,
  emptyCampaignForm,
  validateCampaignForm
} from '../demo-leads.util';

// /demo-accounts/campaigns/new and /demo-accounts/campaigns/:campaignId/edit.
// The code is chosen once (or made by the server) and never changes; the link comes back
// in the answer. Budget and dates are optional.
@Component({
  selector: 'app-demo-campaign-form',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, NumericInputDirective, FieldErrorDirective],
  templateUrl: './demo-campaign-form.component.html',
  styleUrl: './demo-campaign-form.component.scss'
})
export class DemoCampaignFormComponent implements OnInit, HasUnsavedChanges {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(DemoCampaignsService);

  readonly platforms = DEMO_CAMPAIGN_PLATFORMS;
  readonly kinds = DEMO_CAMPAIGN_KINDS;
  readonly limits = DEMO_LEAD_LIMITS;

  currentLang = this.translate.currentLang || 'ar';

  campaignId: string | null = null;
  original: DemoCampaign | null = null;
  form: CampaignFormValue = emptyCampaignForm();
  private baseline = JSON.stringify(this.form);

  loading = false;
  notFound = false;
  loadError: string | null = null;
  saving = false;
  saved = false;
  /** Errors are shown once a save was tried. */
  tried = false;
  serverError: string | null = null;
  codeServerError: string | null = null;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  ngOnInit(): void {
    this.campaignId = this.route.snapshot.paramMap.get('campaignId');
    if (this.campaignId) this.load();
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get isEdit(): boolean {
    return !!this.campaignId;
  }

  get errors(): CampaignFormErrors {
    return validateCampaignForm(this.form, this.isEdit);
  }

  get shownErrors(): CampaignFormErrors {
    return this.tried ? this.errors : {};
  }

  /** The link as it will look (the real one comes back from the server). */
  get linkPreview(): string | null {
    return this.original?.link ?? null;
  }

  load(): void {
    this.loading = true;
    this.notFound = false;
    this.loadError = null;
    this.service.get(this.campaignId!).subscribe({
      next: c => {
        this.original = c;
        this.form = campaignToForm(c);
        this.baseline = JSON.stringify(this.form);
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        const e = readDemoError(err);
        if (e.code === 'DEMO_CAMPAIGN_NOT_FOUND' || e.status === 404) this.notFound = true;
        else this.loadError = demoLeadErrorMessage(e, this.translate);
      },
    });
  }

  onCodeInput(value: string): void {
    // Lower-case as typed; the rule (a-z, 0-9, «-») is checked on save.
    this.form.code = value.toLowerCase();
    this.codeServerError = null;
  }

  save(): void {
    if (this.saving) return;
    this.tried = true;
    this.serverError = null;
    if (Object.keys(this.errors).length) return;

    this.saving = true;
    const body = buildCampaignBody(this.form, this.original);
    const call = this.isEdit ? this.service.update(this.campaignId!, body) : this.service.create(body);
    call.subscribe({
      next: () => {
        this.saving = false;
        this.saved = true;
        this.toastr.success(this.translate.instant(this.isEdit ? 'd3.demoLeads.campaigns.form.updated' : 'd3.demoLeads.campaigns.form.created'));
        this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', 'campaigns']);
      },
      error: err => {
        this.saving = false;
        const e = readDemoError(err);
        const message = demoLeadErrorMessage(e, this.translate);
        if (e.code === 'DEMO_CAMPAIGN_CODE_TAKEN' || e.code === 'DEMO_CAMPAIGN_CODE_INVALID') this.codeServerError = message;
        else this.serverError = message;
      },
    });
  }

  cancel(): void {
    this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', 'campaigns']);
  }

  backToList(): void {
    this.saved = true;
    this.cancel();
  }

  platformLabel(p: string): string {
    return this.translate.instant(`d3.demoLeads.platforms.${p}`);
  }

  // ── Leaving with unsaved edits ────────────────────────────

  hasUnsavedChanges(): boolean {
    if (this.saved || this.loading || this.notFound) return false;
    return JSON.stringify(this.form) !== this.baseline;
  }

  confirmDiscard(): Promise<boolean> {
    return confirmLeaveUnsaved(this.dialog);
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
}
