import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatApiDateLocal } from 'src/app/utils/date-format.util';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { TabsFilterComponent, BuildFilterOption } from '../../../all-builds/tabs-filter/tabs-filter.component';
import { ComplaintService } from '../../services/complaint.service';
import {
  AssignableEmployee,
  EMPLOYEE_COMPLAINANT_TYPES,
  EMPLOYEE_COMPLAINTS_PAGE_SIZE,
  EMPLOYEE_COMPLAINT_REASONS,
  EMPLOYEE_COMPLAINT_STATUSES,
  EmployeeComplaintListItem,
  normalizeComplaintReason,
} from '../../interfaces/complaint.model';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';

const T = 'd3.complaints.employeeDetail';

/**
 * "Complaints against employees" tab: complaints a client (support chat) or a host (support
 * ticket) filed on the Lfeen employee who served them — GET /api/complaints. Each row opens
 * the detail page (complaints/employee/:id), managed there with Complaints.Manage (BUG-4119).
 */
@Component({
  selector: 'app-employee-complaints',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, TabsFilterComponent, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe],
  templateUrl: './employee-complaints.component.html',
  // Same table, filter bar and pagination as the ratings tab next to it.
  styleUrls: ['../client-ratings/client-ratings.component.scss', './employee-complaints.component.scss'],
})
export class EmployeeComplaintsComponent implements OnInit {
  /** List page to open on (restored from ?page= when coming back from a complaint). */
  @Input() initialPage = 1;
  @Output() totalChange = new EventEmitter<number | null>();
  @Output() pageChange = new EventEmitter<number>();

  private destroyRef = inject(DestroyRef);
  private service = inject(ComplaintService);
  private translate = inject(TranslateService);
  private router = inject(Router);
  private rowLinks = inject(RowLinkService);

  status: string | null = null;
  reason: string | null = null;
  complainantType: string | null = null;
  accusedEmployeeUserId: string | null = null;

  // Fields, not getters: app-tabs-filter needs reference-stable inputs.
  filterOptions: BuildFilterOption[] = [];
  activeFilters: Record<string, string> = {};

  rows: EmployeeComplaintListItem[] = [];
  currentPage = 1;
  totalCount = 0;
  totalPages = 1;
  loading = false;
  loadError = false;
  forbidden = false;

  private employees: AssignableEmployee[] = [];
  private listSub?: Subscription;

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  get hasActiveFilters(): boolean {
    return this.status !== null || this.reason !== null || this.complainantType !== null || this.accusedEmployeeUserId !== null;
  }

  ngOnInit(): void {
    this.currentPage = Math.max(1, this.initialPage || 1);
    this.rebuildFilters();
    this.load();

    this.service.getAllAssignableEmployees()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: list => {
          this.employees = list;
          this.rebuildFilters();
        },
        error: () => { /* the employee filter simply stays empty */ },
      });
  }

  onFiltersChange(filters: Record<string, string>): void {
    const norm = (v: string | undefined) => (v && v !== 'all' ? v : null);
    this.status = norm(filters['status']);
    this.reason = norm(filters['reason']);
    this.complainantType = norm(filters['complainantType']);
    this.accusedEmployeeUserId = norm(filters['employee']);
    this.syncActiveFilters();
    this.goTo(1);
  }

  resetFilters(): void {
    this.status = this.reason = this.complainantType = this.accusedEmployeeUserId = null;
    this.syncActiveFilters();
    this.goTo(1);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.goTo(page);
  }

  reload(): void {
    this.load();
  }

  private complaintTree(row: EmployeeComplaintListItem) {
    const lang = this.translate.currentLang || 'ar';
    return this.router.createUrlTree([lang, 'd3', 'complaints', 'employee', row.id], {
      queryParams: { tab: 'employees', ...(this.currentPage > 1 ? { page: this.currentPage } : {}) },
    });
  }

  /** The row's real address, for its link (BUG-4026). */
  complaintHref(row: EmployeeComplaintListItem): string | null {
    return row.id ? this.rowLinks.href(this.complaintTree(row)) : null;
  }

  open(row: EmployeeComplaintListItem, event?: Event): void {
    if (!row.id) return;
    this.rowLinks.open(this.complaintTree(row), event);
  }

  private goTo(page: number): void {
    this.currentPage = page;
    this.pageChange.emit(page);
    this.load();
  }

  private load(): void {
    this.listSub?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.forbidden = false;
    this.listSub = this.service.getEmployeeComplaints({
      page: this.currentPage,
      pageSize: EMPLOYEE_COMPLAINTS_PAGE_SIZE,
      status: this.status ?? undefined,
      reasonCategory: this.reason ?? undefined,
      complainantType: this.complainantType ?? undefined,
      accusedEmployeeUserId: this.accusedEmployeeUserId ?? undefined,
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          // The filters are also sent to the API; this keeps the page right even if it
          // ignores one of them.
          this.rows = res.data.filter(r => this.matchesFilters(r));
          this.totalCount = res.totalCount;
          this.totalPages = res.totalPages;
          this.loading = false;
          if (!this.hasActiveFilters) this.totalChange.emit(res.totalCount);
          // Coming back on a page that no longer exists (complaints were closed meanwhile).
          if (this.currentPage > this.totalPages) this.goTo(this.totalPages);
        },
        error: (err: HttpErrorResponse) => {
          this.rows = [];
          this.totalCount = 0;
          this.totalPages = 1;
          this.loading = false;
          this.forbidden = err?.status === 403;
          this.loadError = !this.forbidden;
          this.totalChange.emit(null);
        },
      });
  }

  private matchesFilters(r: EmployeeComplaintListItem): boolean {
    const same = (a: string | null | undefined, b: string | null) => !b || (a ?? '').trim().toLowerCase() === b.toLowerCase();
    return same(r.status, this.status)
      && (!this.reason || normalizeComplaintReason(r.reasonCategory) === this.reason)
      && same(r.complainantType, this.complainantType)
      && same(r.accusedEmployeeUserId, this.accusedEmployeeUserId);
  }

  private rebuildFilters(): void {
    const all = (labelKey: string) => ({ value: 'all', labelKey });
    this.filterOptions = [
      {
        id: 'status',
        labelKey: 'd3.complaints.employeeList.filters.allStatuses',
        items: [all('d3.complaints.employeeList.filters.allStatuses'),
          ...EMPLOYEE_COMPLAINT_STATUSES.map(s => ({ value: s, labelKey: `${T}.status.${s}` }))],
      },
      {
        id: 'reason',
        labelKey: 'd3.complaints.employeeList.filters.allReasons',
        items: [all('d3.complaints.employeeList.filters.allReasons'),
          ...EMPLOYEE_COMPLAINT_REASONS.map(r => ({ value: r, labelKey: `${T}.reason.${r}` }))],
      },
      {
        id: 'complainantType',
        labelKey: 'd3.complaints.employeeList.filters.allComplainants',
        items: [all('d3.complaints.employeeList.filters.allComplainants'),
          ...EMPLOYEE_COMPLAINANT_TYPES.map(t => ({ value: t, labelKey: `${T}.complainantType.${t}` }))],
      },
      {
        id: 'employee',
        labelKey: 'd3.complaints.hostFilters.allEmployees',
        items: [all('d3.complaints.hostFilters.allEmployees'),
          ...this.employees.map(e => ({ value: e.userId, labelKey: e.fullName }))],
      },
    ];
    this.syncActiveFilters();
  }

  private syncActiveFilters(): void {
    this.activeFilters = {
      status: this.status ?? 'all',
      reason: this.reason ?? 'all',
      complainantType: this.complainantType ?? 'all',
      employee: this.accusedEmployeeUserId ?? 'all',
    };
  }

  /** Localized enum label; an unknown reason reads "unspecified", other unknowns as sent. */
  enumLabel(group: 'status' | 'complainantType' | 'reason' | 'priority', value: string | null | undefined): string {
    const v = group === 'reason' ? normalizeComplaintReason(value) : value?.trim();
    if (!v) return '—';
    const key = `${T}.${group}.${v}`;
    const label = this.translate.instant(key);
    if (label !== key) return label;
    return group === 'reason' ? this.translate.instant(`${T}.reason.Unknown`) : v;
  }

  statusAttr(status: string | null | undefined): string {
    return (status ?? '').trim().toLowerCase();
  }

  reasonAttr(reason: string | null | undefined): string {
    return normalizeComplaintReason(reason).toLowerCase();
  }

  initials(name: string | null | undefined): string {
    return nameInitials(name, { upper: false });
  }

  fmtDate(iso: string | null | undefined): string {
    return formatApiDateLocal(iso ?? null, this.translate.currentLang, true) ?? '—';
  }

  fmt(n: number): string {
    return formatLocalizedNumber(n ?? 0, this.translate.currentLang);
  }
}
