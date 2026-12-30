import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription, catchError, finalize, of } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { canManageDemoLeads, hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import { DepartmentService } from '../../../../services/department.service';
import { DemoLeadsService } from '../../../../services/demo-leads.service';
import { toLocalPhone } from '../../../../interfaces/demo-account.model';
import {
  DEMO_CAMPAIGN_PLATFORMS,
  DEMO_LEAD_LIMITS,
  DEMO_LEAD_REJECT_REASONS,
  DEMO_LEAD_WARNING_KEYS,
  DemoLead,
  DemoLeadVisit,
  DemoLeadWarning
} from '../../../../interfaces/demo-lead.model';
import { formatRiyadhDate, readDemoError } from '../../demo-accounts.util';
import { demoLeadErrorMessage, leadStageClass, leadStageKey } from '../demo-leads.util';
import {
  ApproveLeadDialogComponent,
  ApproveLeadDialogData,
  ApproveLeadDialogResult
} from '../components/approve-lead-dialog.component';
import {
  RejectLeadDialogComponent,
  RejectLeadDialogData,
  RejectLeadDialogResult
} from '../components/reject-lead-dialog.component';

/** Value of the assignee select for «not assigned». */
const UNASSIGNED = '';

// /demo-accounts/leads/:leadId — one demo request: the customer, where they came from, the
// consent proof, warnings (hints only), assignment and notes, and approve / reject.
@Component({
  selector: 'app-demo-lead-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './demo-lead-details.component.html',
  styleUrl: './demo-lead-details.component.scss'
})
export class DemoLeadDetailsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(DemoLeadsService);
  private readonly departments = inject(DepartmentService);
  private readonly login = inject(LoginService);

  readonly canManage = computed(() => canManageDemoLeads(this.login.permissions()));
  /** The trial account's own page needs DemoAccounts.* (it is another module). */
  readonly canOpenAccount = computed(() => {
    const p = this.login.permissions();
    return hasPermission(p, 'demoaccounts.view') || hasPermission(p, 'demoaccounts.manage');
  });
  readonly canResendAccount = computed(() => hasPermission(this.login.permissions(), 'demoaccounts.manage'));
  readonly me = computed<{ id: string; name: string } | null>(() => {
    const u = this.login.currentUser();
    return u?.userId ? { id: u.userId, name: u.fullName || '' } : null;
  });

  readonly unassigned = UNASSIGNED;
  readonly notesMax = DEMO_LEAD_LIMITS.notes;

  currentLang = this.translate.currentLang || 'ar';

  leadId = '';
  lead: DemoLead | null = null;
  loading = true;
  loadError: string | null = null;
  notFound = false;

  employees: { id: string; name: string }[] = [];
  assigning = false;
  notesDraft = '';
  savingNotes = false;
  private dialogOpen = false;
  private request?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.leadId = params.get('leadId') ?? '';
      this.load();
    });
    this.departments.getAllEmployees().pipe(catchError(() => of([])))
      .subscribe(list => {
        this.employees = (Array.isArray(list) ? list : [])
          .filter(e => e?.userId && e.isActive !== false)
          .map(e => ({ id: e.userId, name: e.fullName || e.email }));
      });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.notFound = false;
    this.request = this.service.get(this.leadId).subscribe({
      next: lead => this.setLead(lead),
      error: err => {
        this.loading = false;
        const e = readDemoError(err);
        if (e.code === 'DEMO_LEAD_NOT_FOUND' || e.status === 404) {
          this.notFound = true;
          return;
        }
        this.loadError = demoLeadErrorMessage(e, this.translate);
      },
    });
  }

  private setLead(lead: DemoLead): void {
    this.lead = lead;
    this.notesDraft = lead?.notes ?? '';
    this.loading = false;
  }

  backToList(): void {
    this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', 'leads']);
  }

  // ── Decision ──────────────────────────────────────────────

  get canDecide(): boolean {
    return !!this.lead && this.canManage() && this.lead.status === 'New' && !this.lead.personalDataErased;
  }

  approve(): void {
    if (!this.lead || this.dialogOpen) return;
    this.dialogOpen = true;
    const ref = this.dialog.open(ApproveLeadDialogComponent, {
      width: '560px',
      maxWidth: '94vw',
      disableClose: true,
      autoFocus: false,
      direction: this.dir,
      data: { lead: this.lead } as ApproveLeadDialogData,
    });
    ref.afterClosed().subscribe((result?: ApproveLeadDialogResult) => {
      this.dialogOpen = false;
      if (result?.type === 'approved') {
        this.toastr.success(this.translate.instant('d3.demoLeads.toasts.approved'));
        this.afterDecision(result.lead);
      } else if (result?.type === 'reload') {
        this.toastr.warning(result.message);
        this.load();
      }
    });
  }

  reject(): void {
    if (!this.lead || this.dialogOpen) return;
    this.dialogOpen = true;
    const ref = this.dialog.open(RejectLeadDialogComponent, {
      width: '520px',
      maxWidth: '94vw',
      disableClose: true,
      autoFocus: false,
      direction: this.dir,
      data: { lead: this.lead } as RejectLeadDialogData,
    });
    ref.afterClosed().subscribe((result?: RejectLeadDialogResult) => {
      this.dialogOpen = false;
      if (result?.type === 'rejected') {
        this.toastr.success(this.translate.instant('d3.demoLeads.toasts.rejected'));
        this.afterDecision(result.lead);
      } else if (result?.type === 'reload') {
        this.toastr.warning(result.message);
        this.load();
      }
    });
  }

  /** The answer is the request after the change; when it doesn't carry the request, read it again. */
  private afterDecision(lead: DemoLead | null | undefined): void {
    if (lead && lead.id) this.setLead(lead);
    else this.load();
  }

  // ── Assignment and notes ──────────────────────────────────

  get assigneeValue(): string {
    return this.lead?.assignedToAdminId ?? UNASSIGNED;
  }

  /** The assignee may not be in the employees list (no permission to list them): keep them as an option. */
  get assigneeOptions(): { id: string; name: string }[] {
    const list = [...this.employees];
    const me = this.me();
    if (me && !list.some(e => e.id === me.id)) list.unshift({ id: me.id, name: me.name || this.translate.instant('d3.demoLeads.filters.me') });
    const current = this.lead?.assignedToAdminId;
    if (current && !list.some(e => e.id === current)) list.unshift({ id: current, name: this.lead?.assignedToAdminName || current });
    return list;
  }

  assign(id: string): void {
    if (!this.lead || this.assigning || id === this.assigneeValue) return;
    const option = this.assigneeOptions.find(o => o.id === id);
    this.assigning = true;
    this.service.update(this.lead.id, {
      assignedToAdminId: id || null,
      assignedToAdminName: id ? (option?.name ?? null) : null,
    }).pipe(finalize(() => { this.assigning = false; })).subscribe({
      next: lead => {
        if (lead?.id) {
          // Keep the notes being typed.
          const draft = this.notesDraft;
          this.setLead(lead);
          this.notesDraft = draft;
        } else if (this.lead) {
          this.lead = { ...this.lead, assignedToAdminId: id || null, assignedToAdminName: id ? (option?.name ?? null) : null };
        }
        this.toastr.success(this.translate.instant('d3.demoLeads.toasts.assigned'));
      },
      error: err => this.handleWriteError(err),
    });
  }

  get notesChanged(): boolean {
    return (this.notesDraft ?? '') !== (this.lead?.notes ?? '');
  }

  saveNotes(): void {
    if (!this.lead || this.savingNotes || !this.notesChanged) return;
    this.savingNotes = true;
    const notes = this.notesDraft ?? '';
    this.service.update(this.lead.id, { notes }).pipe(finalize(() => { this.savingNotes = false; })).subscribe({
      next: lead => {
        if (lead?.id) this.setLead(lead);
        else if (this.lead) this.lead = { ...this.lead, notes };
        this.toastr.success(this.translate.instant('d3.demoLeads.toasts.notesSaved'));
      },
      error: err => this.handleWriteError(err),
    });
  }

  private handleWriteError(err: unknown): void {
    const e = readDemoError(err);
    this.toastr.error(demoLeadErrorMessage(e, this.translate));
    if (e.code === 'DEMO_LEAD_CHANGED' || e.code === 'DEMO_LEAD_DATA_ERASED') this.load();
  }

  // ── Display helpers ───────────────────────────────────────

  stageClass(stage: string): string {
    return leadStageClass(stage);
  }

  stageLabel(stage: string): string {
    const key = leadStageKey(stage);
    return key ? this.translate.instant(key) : stage;
  }

  platformLabel(platform: string | null | undefined): string {
    if (!platform) return '';
    return DEMO_CAMPAIGN_PLATFORMS.includes(platform as any)
      ? this.translate.instant(`d3.demoLeads.platforms.${platform}`)
      : platform;
  }

  warningText(w: DemoLeadWarning): string {
    const known = (DEMO_LEAD_WARNING_KEYS as readonly string[]).includes(w.key);
    const text = known ? this.translate.instant(`d3.demoLeads.warnings.${w.key}`) : w.key;
    return w.count && w.count > 0 ? `${text} (${w.count})` : text;
  }

  rejectReasonLabel(reason: string | null | undefined): string {
    if (!reason) return '—';
    return (DEMO_LEAD_REJECT_REASONS as string[]).includes(reason)
      ? this.translate.instant(`d3.demoLeads.rejectReasons.${reason}`)
      : reason;
  }

  /** Choice values from the form (unitsRange / businessType) — translated when known. */
  choice(group: 'units' | 'business', value: string | null | undefined): string {
    if (!value) return '—';
    const key = `d3.demoLeads.choices.${group}.${value}`;
    const text = this.translate.instant(key);
    return text === key ? value : text;
  }

  languageLabel(value: string | null | undefined): string {
    const v = (value ?? '').toLowerCase();
    return v === 'ar' || v === 'en' ? this.translate.instant(`d3.demoLeads.languages.${v}`) : (value || '—');
  }

  visitCampaign(v: DemoLeadVisit | null | undefined): string | null {
    if (!v) return null;
    return v.campaign?.name ?? null;
  }

  date(value: string | null | undefined, withTime = true): string | null {
    return formatRiyadhDate(value, this.currentLang, withTime);
  }

  phone(value: string | null | undefined): string | null {
    return toLocalPhone(value ?? null);
  }

  yesNo(value: boolean | null | undefined): string {
    return this.translate.instant(value ? 'd3.demoLeads.common.yes' : 'd3.demoLeads.common.no');
  }
}
