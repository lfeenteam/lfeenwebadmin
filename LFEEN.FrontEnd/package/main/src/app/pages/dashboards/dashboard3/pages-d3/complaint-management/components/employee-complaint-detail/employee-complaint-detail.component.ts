import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, Subject, Subscription, catchError, combineLatest, debounceTime, distinctUntilChanged, map, of, startWith, switchMap, tap } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { ComplaintService } from '../../services/complaint.service';
import {
  AR_DATE_LOCALE,
  AssignableEmployee,
  EMPLOYEE_COMPLAINT_CLOSED_STATUSES,
  EMPLOYEE_COMPLAINT_TEXT_MAX,
  EmployeeComplaintDetail,
  EmployeeComplaintNote,
  EmployeeComplaintStatus,
  isInactiveEmployee,
  normalizeComplaintReason,
  normalizeEmployeeComplaintStatus,
} from '../../interfaces/complaint.model';
import { DashboardEmptyComponent } from '../../../../../../../components/dashboard3/dashboard-empty/dashboard-empty.component';
import { TextDirPipe } from '../../../../../../../pipes/text-dir.pipe';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { isForbiddenError } from 'src/app/pages/dashboards/dashboard3/utils/transport-error.util';
import { actionErrorMessage, isRecordGoneError } from 'src/app/pages/dashboards/dashboard3/utils/api-error.util';
import { PermissionService } from '../../../../services/permission.service';
import { COMPLAINTS_MANAGE_PERMISSION } from 'src/app/guards/page-access';

/** 'forbidden': the read was refused with a 403 — "no permission", not a connection error (BUG-3836). */
type LoadState = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'error';

type LoadResult =
  | { kind: 'ok'; detail: EmployeeComplaintDetail }
  | { kind: 'notFound' | 'forbidden' | 'error' };

/** A status button: the status it sets and how it reads. */
interface StatusAction {
  target: EmployeeComplaintStatus;
  key: 'startReview' | 'resolve' | 'dismiss' | 'reopen';
  icon: string;
  primary: boolean;
}

const INVESTIGATOR_PAGE_SIZE = 8;

/**
 * Detail of a complaint filed against an employee (GET /api/complaints/{id}), opened from the
 * list or from the "new complaint against an employee" notification (BUG-2813) — these are not
 * tickets, so the ticket detail page (complaints/:id) can't show them.
 *
 * Read-only with Complaints.View. With Complaints.Manage the page also changes the status,
 * assigns or removes the investigator and adds internal notes (BUG-4119).
 */
@Component({
  selector: 'app-employee-complaint-detail',
  standalone: true,
  imports: [A11yModule, CommonModule, FormsModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, TextDirPipe],
  templateUrl: './employee-complaint-detail.component.html',
  // Same look as the ticket detail page (summary strip, profile row, message card, badges, dialog).
  styleUrls: [
    '../host-complaint-detail/host-complaint-detail.component.scss',
    './employee-complaint-detail.component.scss',
  ],
})
export class EmployeeComplaintDetailComponent implements OnInit {
  private translate  = inject(TranslateService);
  private route      = inject(ActivatedRoute);
  private router     = inject(Router);
  private service    = inject(ComplaintService);
  private destroyRef = inject(DestroyRef);
  private perms      = inject(PermissionService);
  private toastr     = inject(ToastrService);

  readonly textMax = EMPLOYEE_COMPLAINT_TEXT_MAX;

  complaint = signal<EmployeeComplaintDetail | null>(null);
  loadState = signal<LoadState>('loading');
  loading   = computed(() => this.loadState() === 'loading');

  /** Complaints.Manage — the only permission the status / assign / notes calls accept. */
  readonly canManage = computed(() => this.perms.has(COMPLAINTS_MANAGE_PERMISSION));

  /** The manage controls are shown only for a loaded complaint. */
  readonly manageable = computed(() => this.canManage() && this.loadState() === 'ready' && !!this.complaint());

  readonly status = computed(() => normalizeEmployeeComplaintStatus(this.complaint()?.status));

  /** The API allows any transition; the buttons offer the ones that make sense from here. */
  readonly statusActions = computed<StatusAction[]>(() => {
    const resolve: StatusAction = { target: 'Resolved', key: 'resolve', icon: 'circle-check', primary: true };
    const dismiss: StatusAction = { target: 'Dismissed', key: 'dismiss', icon: 'circle-x', primary: false };
    switch (this.status()) {
      case 'New':
        return [{ target: 'UnderReview', key: 'startReview', icon: 'player-play', primary: false }, dismiss, resolve];
      case 'UnderReview':
        return [dismiss, resolve];
      case 'Resolved':
      case 'Dismissed':
        return [{ target: 'UnderReview', key: 'reopen', icon: 'rotate-clockwise', primary: false }];
      default:
        return [];
    }
  });

  /** Notes oldest first, so the thread reads top to bottom. Anything without text is skipped. */
  readonly notes = computed<EmployeeComplaintNote[]>(() => {
    const raw = this.complaint()?.notes;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(n => !!n && typeof n.note === 'string' && !!n.note.trim())
      .slice()
      .sort((a, b) => this.timeOf(a.createdAt) - this.timeOf(b.createdAt));
  });

  /** Id of the complaint in the URL — a response for another id is ignored. */
  private complaintId = '';
  private reload$ = new Subject<void>();

  // ── Status ──
  statusBusy = signal<EmployeeComplaintStatus | null>(null);
  /** Resolved / Dismissed ask for the resolution summary first. */
  summaryTarget = signal<EmployeeComplaintStatus | null>(null);
  summaryText = '';
  summaryError = signal<string | null>(null);

  // ── Investigator ──
  showAssignDialog = signal(false);
  assignBusy = signal(false);
  assignError = signal<string | null>(null);
  investigatorSearch = '';
  private search$ = new Subject<string>();
  private employeesSub?: Subscription;
  employees = signal<AssignableEmployee[]>([]);
  loadingEmployees = signal(false);
  employeesFailed = signal(false);
  employeesPage = signal(1);
  employeesTotalPages = signal(1);
  selectedInvestigator = signal<AssignableEmployee | null>(null);

  // ── Notes ──
  noteDraft = '';
  noteBusy = signal(false);

  /** Any request of the page in flight — every action button waits for it. */
  readonly busy = computed(() => !!this.statusBusy() || this.assignBusy() || this.noteBusy());

  ngOnInit(): void {
    // Follow :id (reused component when only the id changes, e.g. from notifications).
    combineLatest([this.route.paramMap, this.reload$.pipe(startWith(undefined))]).pipe(
      map(([params]) => params.get('id') ?? ''),
      tap(id => {
        if (id !== this.complaintId) this.resetManageState();
        this.complaintId = id;
        this.complaint.set(null);
        this.loadState.set('loading');
      }),
      switchMap((id): Observable<LoadResult> => !id
        ? of({ kind: 'notFound' })
        : this.service.getEmployeeComplaintById(id).pipe(
            map((detail): LoadResult => ({ kind: 'ok', detail })),
            catchError(err => of<LoadResult>({
              kind: err?.status === 404 || err?.status === 400 ? 'notFound'
                : isForbiddenError(err) ? 'forbidden'
                : 'error',
            })),
          )),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(result => {
      if (result.kind === 'ok') {
        this.complaint.set(result.detail);
        this.loadState.set('ready');
      } else {
        this.loadState.set(result.kind);
      }
    });

    this.search$.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => {
      if (this.showAssignDialog()) this.loadEmployees(1);
    });
  }

  retryLoad(): void {
    this.reload$.next();
  }

  backToList(): void {
    // Back to the complaints-against-employees tab (and its page) when opened from it.
    const q = this.route.snapshot.queryParamMap;
    const tab = q.get('tab') ?? 'employees';
    const page = q.get('page');
    this.router.navigate(['../../'], {
      relativeTo: this.route,
      queryParams: { tab, ...(page ? { page } : {}) },
    });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  getInitials(name: string | null | undefined): string {
    return nameInitials(name, { fallback: '', singleWord: 1 });
  }

  createdAt(c: EmployeeComplaintDetail): string {
    return this.formatDate(c.createdAt);
  }

  formatDate(iso: string | null | undefined): string {
    if (!iso) return '-';
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '-';
    return date.toLocaleDateString(
      this.currentDir === 'rtl' ? AR_DATE_LOCALE : 'en-US',
      { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    );
  }

  /** Lower-cased status for the shared badge colours (new / pending / resolved / closed). */
  statusAttr(status: string | null | undefined): string {
    return (status ?? '').trim().toLowerCase();
  }

  /**
   * Localized label for a backend enum value. An unknown reason falls back to a generic
   * "unspecified reason" label; other unknown values are shown as the API sent them.
   */
  enumLabel(group: 'status' | 'complainantType' | 'reason' | 'priority', value: string | null | undefined): string {
    // The reason can come as its number or the client app's old "Behavior" name.
    const v = group === 'reason' ? normalizeComplaintReason(value) : value?.trim();
    if (!v) return '-';
    const key = `d3.complaints.employeeDetail.${group}.${v}`;
    const label = this.translate.instant(key);
    if (label !== key) return label;
    return group === 'reason' ? this.translate.instant('d3.complaints.employeeDetail.reason.Unknown') : v;
  }

  // ───────────────────────── Status ─────────────────────────

  runStatusAction(action: StatusAction): void {
    if (!this.manageable() || this.busy()) return;
    if (EMPLOYEE_COMPLAINT_CLOSED_STATUSES.includes(action.target)) {
      // Prefilled with the stored summary, e.g. when a reopened complaint is closed again.
      this.summaryText = this.complaint()?.resolutionSummary?.trim() ?? '';
      this.summaryError.set(null);
      this.summaryTarget.set(action.target);
      return;
    }
    // No summary sent: the API keeps the stored one (reopening keeps how it was closed).
    this.sendStatus(action.target);
  }

  cancelSummary(): void {
    if (this.statusBusy()) return;
    this.summaryTarget.set(null);
    this.summaryText = '';
    this.summaryError.set(null);
  }

  confirmSummary(): void {
    const target = this.summaryTarget();
    if (!target || this.statusBusy()) return;
    const summary = this.summaryText.trim();
    if (!summary) {
      this.summaryError.set(this.translate.instant('d3.complaints.employeeDetail.manage.summaryRequired'));
      return;
    }
    if (summary.length > this.textMax) {
      this.summaryError.set(this.translate.instant('d3.complaints.employeeDetail.manage.tooLong', { max: this.textMax }));
      return;
    }
    this.sendStatus(target, summary);
  }

  private sendStatus(target: EmployeeComplaintStatus, resolutionSummary?: string): void {
    const id = this.complaintId;
    this.statusBusy.set(target);
    this.summaryError.set(null);
    this.service.updateEmployeeComplaintStatus(id, {
      status: target,
      ...(resolutionSummary !== undefined ? { resolutionSummary } : {}),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (id !== this.complaintId) return;
        this.statusBusy.set(null);
        this.summaryTarget.set(null);
        this.summaryText = '';
        this.toastr.success(this.translate.instant('d3.complaints.employeeDetail.manage.statusChanged', {
          status: this.enumLabel('status', target),
        }));
        this.refresh();
      },
      error: err => {
        if (id !== this.complaintId) return;
        this.statusBusy.set(null);
        const message = actionErrorMessage(err, this.translate, 'd3.complaints.employeeDetail.manage.statusError');
        if (this.summaryTarget() && !isRecordGoneError(err)) {
          // Keep the dialog and the typed summary so it can be fixed and sent again.
          this.summaryError.set(message);
        } else {
          this.summaryTarget.set(null);
          this.toastr.error(message);
        }
        this.refreshAfterRejectedWrite(err);
      },
    });
  }

  // ───────────────────────── Investigator ─────────────────────────

  openAssignDialog(): void {
    if (!this.manageable() || this.busy()) return;
    this.assignError.set(null);
    this.selectedInvestigator.set(null);
    this.investigatorSearch = '';
    this.showAssignDialog.set(true);
    this.loadEmployees(1);
  }

  closeAssignDialog(): void {
    if (this.assignBusy()) return;
    this.showAssignDialog.set(false);
    this.employeesSub?.unsubscribe();
    this.employees.set([]);
    this.loadingEmployees.set(false);
    this.selectedInvestigator.set(null);
    this.assignError.set(null);
  }

  onSearchInput(value: string): void {
    this.investigatorSearch = value;
    this.search$.next(value.trim());
  }

  loadEmployees(page: number): void {
    this.employeesSub?.unsubscribe();
    this.loadingEmployees.set(true);
    this.employeesFailed.set(false);
    const search = this.investigatorSearch.trim() || undefined;
    this.employeesSub = this.service.getAssignableEmployees(search, page, INVESTIGATOR_PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          const list = Array.isArray(res?.data) ? res.data : [];
          this.employees.set(page === 1 ? list : [...this.employees(), ...list]);
          this.employeesPage.set(res?.page || page);
          this.employeesTotalPages.set(res?.totalPages || 1);
          this.loadingEmployees.set(false);
        },
        error: () => {
          this.loadingEmployees.set(false);
          this.employeesFailed.set(true);
        },
      });
  }

  loadMoreEmployees(): void {
    if (this.loadingEmployees() || this.employeesPage() >= this.employeesTotalPages()) return;
    this.loadEmployees(this.employeesPage() + 1);
  }

  /** Why an employee can't be picked, or null when they can. */
  investigatorBlock(e: AssignableEmployee): 'accused' | 'current' | 'inactive' | null {
    const c = this.complaint();
    if (c?.accusedEmployeeUserId && this.sameId(e.userId, c.accusedEmployeeUserId)) return 'accused';
    if (c?.assignedInvestigatorUserId && this.sameId(e.userId, c.assignedInvestigatorUserId)) return 'current';
    if (isInactiveEmployee(e)) return 'inactive';
    return null;
  }

  selectInvestigator(e: AssignableEmployee): void {
    if (this.assignBusy() || this.investigatorBlock(e)) return;
    this.assignError.set(null);
    this.selectedInvestigator.set(e);
  }

  isSelected(e: AssignableEmployee): boolean {
    const s = this.selectedInvestigator();
    return !!s && this.sameId(s.userId, e.userId);
  }

  confirmAssign(): void {
    const employee = this.selectedInvestigator();
    if (!employee || this.assignBusy()) return;
    this.sendAssign(employee.userId, employee.fullName);
  }

  /** Removes the investigator (investigatorUserId: null). */
  unassign(): void {
    if (this.assignBusy() || !this.complaint()?.assignedInvestigatorUserId) return;
    this.sendAssign(null, null);
  }

  private sendAssign(userId: string | null, name: string | null): void {
    const id = this.complaintId;
    this.assignBusy.set(true);
    this.assignError.set(null);
    this.service.assignEmployeeComplaint(id, userId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (id !== this.complaintId) return;
        this.assignBusy.set(false);
        this.closeAssignDialog();
        this.toastr.success(userId
          ? this.translate.instant('d3.complaints.employeeDetail.manage.assigned', { name: name?.trim() || '-' })
          : this.translate.instant('d3.complaints.employeeDetail.manage.unassigned'));
        this.refresh();
      },
      error: err => {
        if (id !== this.complaintId) return;
        this.assignBusy.set(false);
        const message = actionErrorMessage(err, this.translate, 'd3.complaints.employeeDetail.manage.assignError');
        if (isRecordGoneError(err)) {
          this.closeAssignDialog();
          this.toastr.error(message);
        } else {
          this.assignError.set(message);
        }
        this.refreshAfterRejectedWrite(err);
      },
    });
  }

  // ───────────────────────── Notes ─────────────────────────

  get noteLength(): number {
    return this.noteDraft.trim().length;
  }

  addNote(): void {
    if (!this.manageable() || this.noteBusy()) return;
    const note = this.noteDraft.trim();
    if (!note || note.length > this.textMax) return;
    const id = this.complaintId;
    this.noteBusy.set(true);
    this.service.addEmployeeComplaintNote(id, note).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (id !== this.complaintId) return;
        this.noteBusy.set(false);
        this.noteDraft = '';
        this.toastr.success(this.translate.instant('d3.complaints.employeeDetail.manage.noteAdded'));
        this.refresh();
      },
      error: err => {
        if (id !== this.complaintId) return;
        // The draft stays, so nothing typed is lost.
        this.noteBusy.set(false);
        this.toastr.error(actionErrorMessage(err, this.translate, 'd3.complaints.employeeDetail.manage.noteError'));
        this.refreshAfterRejectedWrite(err);
      },
    });
  }

  // ───────────────────────── Shared ─────────────────────────

  /** Esc closes an open dialog — not while its request is in flight. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.summaryTarget()) this.cancelSummary();
    else if (this.showAssignDialog()) this.closeAssignDialog();
  }

  /** Re-reads the complaint without the loading skeleton (after a successful action). */
  private refresh(): void {
    const id = this.complaintId;
    if (!id) return;
    this.service.getEmployeeComplaintById(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: detail => {
        if (id !== this.complaintId) return;
        this.complaint.set(detail);
      },
      error: err => {
        if (id !== this.complaintId) return;
        if (isRecordGoneError(err)) {
          this.complaint.set(null);
          this.loadState.set('notFound');
        }
      },
    });
  }

  /**
   * A refused write may mean the complaint changed or was deleted elsewhere: a missing one
   * shows the "not found" state, a rejected one is re-read so the page shows the current data.
   */
  private refreshAfterRejectedWrite(err: unknown): void {
    if (isRecordGoneError(err)) {
      this.complaint.set(null);
      this.loadState.set('notFound');
      return;
    }
    const status = err instanceof HttpErrorResponse ? err.status : 0;
    if (status === 400 || status === 409) this.refresh();
  }

  /** Closes the dialogs and drops drafts when another complaint is opened in place. */
  private resetManageState(): void {
    this.employeesSub?.unsubscribe();
    this.statusBusy.set(null);
    this.summaryTarget.set(null);
    this.summaryText = '';
    this.summaryError.set(null);
    this.showAssignDialog.set(false);
    this.assignBusy.set(false);
    this.assignError.set(null);
    this.employees.set([]);
    this.loadingEmployees.set(false);
    this.selectedInvestigator.set(null);
    this.noteDraft = '';
    this.noteBusy.set(false);
  }

  private sameId(a: string | null | undefined, b: string | null | undefined): boolean {
    return !!a && !!b && a.toLowerCase() === b.toLowerCase();
  }

  private timeOf(iso: string | null | undefined): number {
    const t = iso ? new Date(iso).getTime() : NaN;
    return Number.isNaN(t) ? 0 : t;
  }
}
