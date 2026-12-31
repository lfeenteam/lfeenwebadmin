import { Component, OnInit, OnDestroy, effect, ChangeDetectorRef, DestroyRef, Injector, computed, inject } from '@angular/core';
import { combineLatest } from 'rxjs';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { DepartmentService } from '../../services/department.service';
import { Department, DepartmentRole, Employee } from '../../interfaces/department.model';
import { StatItem } from '../../interfaces/stats.model';
import { ADMIN_AUDIT_ACTION_GROUPS, ADMIN_AUDIT_STATUSES, AdminOperationAuditItem } from '../../interfaces/operation-audit.model';
import { OperationAuditsService } from '../../services/operation-audits.service';
import { LoginService } from '../../services/login/login.service';
import { TranslateService, TranslateModule } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { AddEmployeeDialogComponent } from './components/add-employee-dialog/add-employee-dialog.component';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from './components/delete-confirm-dialog/delete-confirm-dialog.component';
import { TeamHeaderComponent } from './components/team-header/team-header.component';
import { EmployeeListComponent } from './components/employee-list/employee-list.component';
import { EmployeeRowAction, isSameUser } from './components/all-employees/all-employees.component';
import { refocusMenuTrigger } from 'src/app/utils/dialog-trigger-focus.util';
import { StatsRowComponent } from './components/stats-row/stats-row.component';
import { TabsBarComponent } from './components/tabs-bar/tabs-bar.component';
import { DeptCardComponent } from './components/dept-card/dept-card.component';
import { LogsFilterComponent, LogsFilterOption } from './components/logs-filter/logs-filter.component';
import { OpsLogTableComponent } from './components/ops-log-table/ops-log-table.component';
import {
  AUDIT_DETAIL_NOT_FOUND,
  AuditDetailDrawerComponent,
  AuditDetailDrawerData
} from './components/audit-detail-drawer/audit-detail-drawer.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { appLocale } from 'src/app/utils/locale-format.util';
import { PermissionService } from '../../services/permission.service';
import {
  canToggleActive,
  canViewOwnDepartmentOnly,
  canViewTeamDepartments,
  employeeActions,
  hasPermission,
  OPERATION_AUDITS_EXPORT_PERMISSION
} from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { employeeActionErrorMessage, isEmployeeGoneError } from './employee-action-error.util';

@Component({
  selector: 'app-team-management',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    TranslateModule,
    MaterialModule,
    TablerIconsModule,
    TeamHeaderComponent,
    EmployeeListComponent,
    StatsRowComponent,
    TabsBarComponent,
    DeptCardComponent,
    LogsFilterComponent,
    OpsLogTableComponent,
    DashboardLoadingComponent,
    DashboardEmptyComponent,
    AppPluralPipe
  ],
  // Scoped here so audit rows are discarded with the page (never shared across sign-ins).
  providers: [OperationAuditsService],
  templateUrl: './team-management.component.html',
  styleUrl: './team-management.component.scss'
})
export class TeamManagementComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly pageTitleOverride = inject(PageTitleOverrideService);
  private readonly loginService = inject(LoginService);
  readonly audits = inject(OperationAuditsService);

  readonly canViewAudits = computed(() =>
    this.loginService.permissions().some(p => p.toLowerCase() === 'operationaudits.view')
  );

  /** The signed-in admin: their own row hides Deactivate / Delete (the API refuses both, BUG-3908). */
  readonly currentUserId = computed<string | null>(() => this.loginService.currentUser()?.userId ?? null);

  private readonly perms = inject(PermissionService);
  /**
   * Each action needs its own Departments.* permission: departments and their employees
   * are all under DepartmentsController (create / update / activate / deactivate / delete).
   * Holding one of them no longer shows the others (BUG-2739, BUG-4116).
   */
  readonly can = computed(() => this.perms.actions('departments'));
  /**
   * Employee rows and «إضافة موظف»: Admins.Create / Admins.Delete and IT/CS/Ops.Manage also
   * count here, beside the Departments.* ones (BUG-4286). See employeeActions.
   */
  readonly employeeCan = computed(() => employeeActions(this.loginService.permissions()));
  /** «تصدير CSV» on the log tab needs OperationAudits.Export (BUG-4286). */
  readonly canExportAudits = computed(() =>
    hasPermission(this.loginService.permissions(), OPERATION_AUDITS_EXPORT_PERMISSION)
  );

  /**
   * «هيكل الأقسام» / «كل الموظفين» and the departments list need Departments.View; an admin
   * with only OperationAudits.View gets the log tab alone (BUG-3704). See canViewTeamDepartments.
   */
  readonly canViewDepartments = computed(() => canViewTeamDepartments(this.loginService.permissions()));
  /**
   * IT.View / CS.View / Ops.View without Departments.View: only their own department's page
   * opens; the structure and all-employees tabs stay hidden (BUG-4166).
   */
  readonly canViewOwnDepartment = computed(() => canViewOwnDepartmentOnly(this.loginService.permissions()));
  /** The employees' role filter reads GET /api/roles, which needs Roles.View (BUG-3704). */
  readonly canViewRoles = computed(() => this.perms.has('roles.view'));

  activeTab: 'structure' | 'employees' | 'logs' = 'structure';
  stats: StatItem[] = [];
  departmentId: string | null = null;
  selectedDepartment: Department | null = null;
  /** /team-management/:id points at a department that doesn't exist (BUG-3638). */
  deptNotFound = false;
  /** The API refused this department (another department's id for a department-only admin), BUG-4166. */
  accessDenied = false;
  /** A department-only admin on the list URL, while their own department is looked up (BUG-4166). */
  openingOwnDepartment = false;

  // Synced from service signals via effect()
  departments: Department[] = [];
  totalPages = 1;
  totalCount = 0;
  currentPage = 1;
  pageNumbers: number[] = [];
  isLoadingDepts = false;
  deptsLoadFailed = false;

  employees: Employee[] = [];
  filterDepartments: Department[] = [];
  filterRoles: DepartmentRole[] = [];
  employeeTotalPages = 1;
  employeeTotalCount = 0;
  employeeCurrentPage = 1;
  employeePageNumbers: number[] = [];
  isLoadingEmployees = false;
  employeesLoadFailed = false;

  // The API's catalog lists every audited action (BUG-3701); the built-in list is only a fallback.
  readonly auditActionGroups = computed(() => this.audits.catalogGroups() ?? ADMIN_AUDIT_ACTION_GROUPS);
  readonly auditStatuses = ADMIN_AUDIT_STATUSES;
  logsDeptOptions: LogsFilterOption[] = [];

  iconMap: { [key: string]: string } = {
    'CS': 'headset',
    'IT': 'code',
    'OPS': 'briefcase',
    'TECH': 'settings'
  };

  constructor(
    private departmentService: DepartmentService,
    private translate: TranslateService,
    private route: ActivatedRoute,
    private router: Router,
    private dialog: MatDialog,
    private toastr: ToastrService,
    private cdr: ChangeDetectorRef
  ) {
    // Sync departments signals
    effect(() => {
      this.departments = this.departmentService.departments();
      this.totalPages = this.departmentService.totalPages();
      this.totalCount = this.departmentService.totalCount();
      this.currentPage = this.departmentService.currentPage();
      this.isLoadingDepts = this.departmentService.isLoading();
      this.deptsLoadFailed = !!this.departmentService.departmentsError();
      this.pageNumbers = Array.from({ length: this.totalPages }, (_, i) => i + 1);
      if (!this.departmentId) this.updateStats();
      this.cdr.markForCheck();
    });

    // Sync employees signals
    effect(() => {
      this.employees = this.departmentService.employees();
      this.employeeTotalPages = this.departmentService.employeeTotalPages();
      this.employeeTotalCount = this.departmentService.employeeTotalCount();
      this.employeeCurrentPage = this.departmentService.employeeCurrentPage();
      this.isLoadingEmployees = this.departmentService.isLoadingEmployees();
      this.employeesLoadFailed = !!this.departmentService.employeesError();
      this.employeePageNumbers = Array.from({ length: this.employeeTotalPages }, (_, i) => i + 1);
      if (this.departmentId) this.updateStats();
      this.cdr.markForCheck();
    });

    // Refresh the audit stat cards whenever their counts arrive
    effect(() => {
      this.audits.stats();
      if (this.activeTab === 'logs') this.updateStats();
      this.cdr.markForCheck();
    });

    // BUG-3952: the log's page lives in the URL (?tab=logs&page=2). Every page change — the
    // pager, or a filter that sends it back to 1 — is written there.
    toObservable(this.audits.currentPage)
      .pipe(takeUntilDestroyed())
      .subscribe(page => this.syncAuditPage(page));

    // A page past the end (e.g. an old link): go to the last one.
    toObservable(this.audits.list)
      .pipe(takeUntilDestroyed())
      .subscribe(list => {
        if (list && !list.items.length && list.totalCount > 0 && this.audits.currentPage() > this.audits.totalPages()) {
          this.audits.setPage(this.audits.totalPages());
        }
      });
  }

  private auditPageFrom(value: unknown): number {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 ? n : 1;
  }

  private syncAuditPage(page: number): void {
    if (this.activeTab !== 'logs' || this.departmentId) return;
    if (this.auditPageFrom(this.route.snapshot.queryParamMap.get('page')) === page) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: page > 1 ? page : null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  ngOnInit(): void {
    this.loadEmployeeFilterOptions();

    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadEmployeeFilterOptions();
        if (this.departmentId) {
          this.loadDepartmentDetails(this.departmentId);
        }
      });

    combineLatest([this.route.params, this.route.queryParams])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([params, queryParams]) => {
        const nextId = params['id'] || null;
        // A department's page is all DepartmentsController: a log-only admin goes to the log (BUG-3704).
        // A department-only admin (IT/CS/Ops.View) opens their own department's page (BUG-4166).
        if (nextId && !this.canViewDepartments() && !this.canViewOwnDepartment()) {
          this.router.navigate(['/', this.currentLang, 'd3', 'team-management'], { queryParams: { tab: 'logs' }, replaceUrl: true });
          return;
        }
        if (nextId !== this.departmentId) {
          this.deptNotFound = false;
          this.accessDenied = false;
          this.selectedDepartment = null;
        }
        this.openingOwnDepartment = false;
        this.departmentId = nextId;
        if (this.departmentId) {
          this.activeTab = 'employees';
          this.loadDepartmentDetails(this.departmentId);
        } else {
          this.pageTitleOverride.clear();
          if (queryParams['tab'] === 'employees' && this.canViewDepartments()) {
            this.setActiveTab('employees');
            this.focusEmployee(queryParams['employeeId']);
          } else if ((queryParams['tab'] === 'logs' || !this.canViewDepartments()) && this.canViewAudits()) {
            // Without Departments.View the log is the page's only tab, whatever ?tab says (BUG-3704).
            // BUG-3952: the page is set before the tab opens, so the first request asks for it.
            // Already on the log, only the page moves — no extra reload of the same page.
            const page = this.auditPageFrom(queryParams['page']);
            if (this.activeTab !== 'logs') {
              this.audits.setPage(page);
              this.setActiveTab('logs');
            } else if (page !== this.audits.currentPage()) {
              this.audits.setPage(page);
            }
          } else if (this.canViewOwnDepartment()) {
            this.openOwnDepartment();
          } else {
            this.activeTab = 'structure';
            this.updateStats();
          }
        }
      });
  }

  ngOnDestroy(): void {
    this.pageTitleOverride.clear();
  }

  /**
   * BUG-4166: a department-only admin has no structure / all-employees list. On the list URL
   * they go to their own department — the API's department list holds only theirs. With none,
   * or a refusal, the page says "no permission" instead of an empty structure.
   */
  private openOwnDepartment(): void {
    this.openingOwnDepartment = true;
    this.accessDenied = false;
    this.departmentService.getAllDepartmentsForDropdown().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: departments => {
        if (this.departmentId || !this.openingOwnDepartment) return;
        const own = departments[0];
        if (own?.id) {
          this.router.navigate(['/', this.currentLang, 'd3', 'team-management', own.id], { replaceUrl: true });
          return;
        }
        this.openingOwnDepartment = false;
        this.accessDenied = true;
        this.cdr.markForCheck();
      },
      error: () => {
        if (this.departmentId || !this.openingOwnDepartment) return;
        this.openingOwnDepartment = false;
        this.accessDenied = true;
        this.cdr.markForCheck();
      }
    });
  }

  /**
   * ?employeeId=<userId> (the header search, TAS-2999): there's no employee page, so the
   * employees list is narrowed to that one employee — searched by name (then phone), the
   * only fields the employees search matches; an e-mail there finds nothing (BUG-4151).
   * The param is dropped once read; the search box keeps the filter until it's cleared.
   */
  private focusEmployee(employeeId: unknown): void {
    const id = typeof employeeId === 'string' ? employeeId.trim() : '';
    if (!id) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { employeeId: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.departmentService.getEmployeeById(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: employee => {
        this.departmentService.setEmployeeRoleId(null);
        this.departmentService.setEmployeeDeptFilter(null);
        this.departmentService.setEmployeeSearch(employee.fullName?.trim() || employee.phoneNumber?.trim() || '');
        this.cdr.markForCheck();
      },
      error: () => this.toastr.error(this.translate.instant('d3.globalSearch.itemNotFound')),
    });
  }

  // Cancelled on leave: a late failure must not toast on the next page (BUG-4036).
  // Each list is asked for only when its permission is held, so a 403 can't toast (BUG-3704).
  loadEmployeeFilterOptions(): void {
    if (!this.canViewDepartments()) return;

    this.departmentService.getAllDepartmentsForDropdown().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: departments => {
        this.filterDepartments = departments;
        this.logsDeptOptions = departments.map(dept => ({
          value: dept.id,
          label: (this.currentLang === 'ar' ? dept.nameAr : dept.nameEn) ?? dept.name ?? dept.code
        }));
        this.cdr.markForCheck();
      },
      error: () => this.toastr.error(this.translate.instant('d3.toast.errorOp'))
    });

    if (!this.canViewRoles()) return;
    this.departmentService.getAllRolesForDropdown().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: roles => {
        this.filterRoles = roles.filter(role => !role.isDeleted);
        this.cdr.markForCheck();
      },
      error: () => this.toastr.error(this.translate.instant('d3.toast.errorOp'))
    });
  }

  retryDepartments(): void {
    this.departmentService.reloadDepartments();
  }

  retryEmployees(): void {
    this.departmentService.reloadEmployees();
  }

  onEmployeeSearch(query: string): void {
    this.departmentService.setEmployeeSearch(query);
  }

  onFilterDept(deptId: string): void {
    this.departmentService.setEmployeeDeptFilter(deptId || null);
  }

  onFilterRole(roleId: string): void {
    this.departmentService.setEmployeeRoleId(roleId || null);
  }

  /** On a department's page the department id is the page itself, not a filter. */
  get employeeFilters(): { search: string; deptId: string; roleId: string } {
    return {
      search: this.departmentService.employeeSearch(),
      deptId: this.departmentId ? '' : this.departmentService.employeeDeptId() ?? '',
      roleId: this.departmentService.employeeRoleId() ?? '',
    };
  }

  get hasEmployeeFilters(): boolean {
    const f = this.employeeFilters;
    return !!(f.search.trim() || f.deptId || f.roleId);
  }

  clearEmployeeFilters(): void {
    this.departmentService.setEmployeeSearch('');
    this.departmentService.setEmployeeRoleId(null);
    if (!this.departmentId) this.departmentService.setEmployeeDeptFilter(null);
  }

  loadDepartmentDetails(id: string): void {
    // Cancelled on leave so a late reply can't set the next page's title (BUG-4036).
    this.departmentService.getDepartmentById(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (dept) => {
        if (id !== this.departmentId) return;
        this.deptNotFound = false;
        this.selectedDepartment = dept;
        this.updateStats();
        this.pageTitleOverride.set(
          this.currentLang === 'ar' ? (dept.nameAr ?? dept.name) : (dept.nameEn ?? dept.name)
        );
        this.cdr.markForCheck();
      },
      // The department doesn't exist (404, or 400 for a malformed id): show "not found"
      // with a way back instead of the employees list's retry bar (BUG-3638).
      error: (err: { status?: number }) => {
        if (id !== this.departmentId) return;
        if (err?.status === 404 || err?.status === 400) {
          this.deptNotFound = true;
          this.selectedDepartment = null;
          this.cdr.markForCheck();
        } else if (err?.status === 403) {
          // Another department's page for a department-only admin: "no permission",
          // not the employees list's retry bar (BUG-4166).
          this.accessDenied = true;
          this.selectedDepartment = null;
          this.cdr.markForCheck();
        }
      }
    });

    this.departmentService.loadEmployeesForDept(id);
  }

  backToTeam(): void {
    this.router.navigate(['/', this.currentLang, 'd3', 'team-management']);
  }

  // Tab clicks go through the URL (?tab=) so a refresh reopens the same tab;
  // the queryParams subscription then calls setActiveTab.
  onTabChange(tab: 'structure' | 'employees' | 'logs'): void {
    if (this.departmentId) {
      this.setActiveTab(tab);
      return;
    }
    this.router.navigate([], {
      relativeTo: this.route,
      // The page belongs to the log only (BUG-3952); the log keeps its page when reopened.
      queryParams: {
        tab: tab === 'structure' ? null : tab,
        page: tab === 'logs' && this.audits.currentPage() > 1 ? this.audits.currentPage() : null
      },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  setActiveTab(tab: 'structure' | 'employees' | 'logs'): void {
    if (tab === 'logs' && !this.canViewAudits()) return;
    if (tab !== 'logs' && !this.canViewDepartments()) return;

    this.activeTab = tab;
    if (tab === 'employees' && !this.departmentId) {
      this.loadAllEmployees();
    }
    if (tab === 'logs') {
      this.audits.activate();
    }
    this.updateStats();
  }

  // ── Operation audits ───────────────────────────────────────
  openAuditDetails(item: AdminOperationAuditItem): void {
    const isRtl = this.currentLang === 'ar';
    const dialogRef = this.dialog.open<AuditDetailDrawerComponent, AuditDetailDrawerData, string>(
      AuditDetailDrawerComponent,
      {
        data: { item, lang: this.currentLang },
        // The drawer reads details through this page's OperationAuditsService instance.
        injector: this.injector,
        direction: isRtl ? 'rtl' : 'ltr',
        // Slides in from the inline-end side: left in Arabic, right in English.
        position: isRtl ? { top: '0', left: '0' } : { top: '0', right: '0' },
        width: '480px',
        maxWidth: '100vw',
        height: '100vh',
        autoFocus: false,
        panelClass: 'audit-drawer-panel',
        backdropClass: 'audit-drawer-backdrop'
      }
    );

    dialogRef.afterClosed().subscribe(result => {
      if (result === AUDIT_DETAIL_NOT_FOUND) this.audits.reload();
    });
  }

  loadAllEmployees(): void {
    this.departmentService.loadEmployeesForDept(null);
    this.updateStats();
  }

  updateStats(): void {
    if (this.departmentId && this.selectedDepartment) {
      const s = this.departmentService.deptEmployeeStats();
      // BUG-4507: tabler icons take the card's text-{color}; the old <img> SVGs had
      // fixed strokes (#111110) that disappeared in dark mode.
      this.stats = [
        { label: 'd3.teamManagement.stats.totalEmployees', value: s?.totalTeam ?? this.selectedDepartment.employeeCount, icon: 'users', color: 'primary', valueColor: 'var(--d3-ink-950)' },
        { label: 'd3.teamManagement.stats.activeManagers', value: s?.activeManagers ?? 0, icon: 'user-check', color: 'success', valueColor: 'var(--d3-green-700)' },
        { label: 'd3.teamManagement.stats.pendingActivation', value: s?.inactiveEmployees ?? 0, icon: 'clock-hour-4', color: 'warning', valueColor: 'var(--d3-amber-700)' }
      ];
    } else if (this.activeTab === 'structure') {
      const s = this.departmentService.departmentStats();
      this.stats = [
        { label: 'd3.teamManagement.stats.totalEmployees',  value: s?.totalEmployees  ?? '—', icon: 'users',      color: 'primary', valueColor: 'var(--d3-ink-950)'    },
        { label: 'd3.teamManagement.stats.departmentCount', value: s?.totalDepartments ?? '—', icon: 'archive',    color: 'accent',  valueColor: 'var(--d3-ink-950)'    },
        { label: 'd3.teamManagement.stats.activeManagers',  value: s?.activeManagers   ?? '—', icon: 'user-check', color: 'success', valueColor: 'var(--d3-green-700)' },
      ];
    } else if (this.activeTab === 'logs') {
      const s = this.audits.stats();
      const fmt = (n: number | null | undefined) =>
        n == null ? '—' : n.toLocaleString(appLocale(this.currentLang));
      this.stats = [
        { label: 'd3.teamManagement.stats.totalOps', value: fmt(s?.total), icon: 'database', color: 'primary', valueColor: 'var(--d3-ink-950)' },
        { label: 'd3.teamManagement.stats.successfulOps', value: fmt(s?.succeeded), icon: 'circle-check', color: 'success', valueColor: 'var(--d3-green-700)' },
        { label: 'd3.teamManagement.stats.userErrorOps', value: fmt(s?.userError), icon: 'alert-circle', color: 'orange', valueColor: 'var(--d3-orange-700)' },
        { label: 'd3.teamManagement.stats.failedOps', value: fmt(s?.failed), icon: 'alert-triangle', color: 'danger', valueColor: 'var(--d3-red-700)' },
        { label: 'd3.teamManagement.stats.rejectedOps', value: fmt(s?.denied), icon: 'circle-x', color: 'warning', valueColor: 'var(--d3-amber-700)' }
      ];
    } else {
      const s = this.departmentService.departmentStats();
      this.stats = [
        { label: 'd3.teamManagement.stats.totalEmployees',  value: s?.totalEmployees   ?? '—', icon: 'users',   color: 'primary', valueColor: 'var(--d3-ink-950)' },
        { label: 'd3.teamManagement.stats.departmentCount', value: s?.totalDepartments ?? '—', icon: 'archive', color: 'accent',  valueColor: 'var(--d3-ink-950)' },
      ];
    }
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.departmentService.goToPage(page);
  }

  changeEmployeePage(page: number): void {
    if (page < 1 || page > this.employeeTotalPages) return;
    this.departmentService.goToEmployeePage(page);
  }

  /** Row ⋮ actions carry the ⋮ button: focus goes back to it when their dialog closes (BUG-4237). */
  onEditEmployee({ employee, trigger }: EmployeeRowAction): void {
    if (!this.employeeCan().update) return;
    const deptId = this.departmentId || employee.departmentId || '';

    const dialogRef = this.dialog.open(AddEmployeeDialogComponent, {
      width: '640px',
      maxWidth: '95vw',
      // Your own row: the API refuses changing your own roles (CannotModifyOwnRoles), so the dialog locks them (BUG-4476).
      data: { departmentId: deptId, employee, isSelf: isSameUser(employee.userId, this.currentUserId()) },
      panelClass: 'custom-dialog-container'
    });

    dialogRef.afterClosed().subscribe(result => {
      refocusMenuTrigger(trigger);
      if (result) {
        if (this.departmentId) this.loadDepartmentDetails(this.departmentId);
        else this.loadAllEmployees();
      }
    });
  }

  onDeleteEmployee({ employee, trigger }: EmployeeRowAction): void {
    if (!this.employeeCan().delete) return;
    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      width: '440px',
      data: { title: 'common.deleteConfirmTitle', message: 'common.deleteConfirmMessage' },
      panelClass: 'custom-confirm-dialog',
      ...DELETE_CONFIRM_A11Y
    });

    dialogRef.afterClosed().subscribe(result => {
      refocusMenuTrigger(trigger);
      if (result) {
        this.departmentService.deleteEmployee(employee.userId).subscribe({
          next: () => {
            this.toastr.success(this.translate.instant('d3.toast.deleteEmployeeSuccess'));
            if (this.departmentId) this.loadDepartmentDetails(this.departmentId);
            else this.loadAllEmployees();
          },
          error: (err) => this.onEmployeeActionError(err, 'd3.toast.deleteEmployeeError')
        });
      }
    });
  }

  onToggleStatusEmployee({ employee, trigger }: EmployeeRowAction): void {
    if (!canToggleActive(this.employeeCan(), employee.isActive)) return;
    const isActivating = !employee.isActive;
    const titleKey = isActivating ? 'common.activateConfirmTitle' : 'common.deactivateConfirmTitle';
    const messageKey = isActivating ? 'common.activateConfirmMessage' : 'common.deactivateConfirmMessage';

    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      width: '440px',
      data: { title: titleKey, message: messageKey, tone: isActivating ? 'success' : 'warning' },
      panelClass: 'custom-confirm-dialog',
      ...DELETE_CONFIRM_A11Y
    });

    dialogRef.afterClosed().subscribe(result => {
      refocusMenuTrigger(trigger);
      if (result) {
        const call$ = isActivating
          ? this.departmentService.activateEmployee(employee.userId)
          : this.departmentService.deactivateEmployee(employee.userId);

        call$.subscribe({
          next: () => {
            const successKey = isActivating ? 'd3.toast.activateEmployeeSuccess' : 'd3.toast.deactivateEmployeeSuccess';
            this.toastr.success(this.translate.instant(successKey));
            if (this.departmentId) this.loadDepartmentDetails(this.departmentId);
            else this.loadAllEmployees();
          },
          error: (err) => this.onEmployeeActionError(
            err,
            isActivating ? 'd3.toast.activateEmployeeError' : 'd3.toast.deactivateEmployeeError'
          )
        });
      }
    });
  }

  /**
   * A refused delete / activate / deactivate: show the server's reason (own account, super admin…),
   * and reload when the employee is already gone so the stale row disappears (BUG-3908).
   */
  private onEmployeeActionError(err: unknown, fallbackKey: string): void {
    this.toastr.error(employeeActionErrorMessage(err, this.translate, fallbackKey));
    if (isEmployeeGoneError(err)) {
      if (this.departmentId) this.loadDepartmentDetails(this.departmentId);
      else this.loadAllEmployees();
    }
  }

  onHeaderAction(): void {
    if (this.activeTab === 'structure') {
      if (!this.can().create) return;
      this.router.navigate(['add'], { relativeTo: this.route });
    } else if (this.activeTab === 'employees' || this.departmentId) {
      this.openAddEmployeeDialog();
    }
  }

  openAddEmployeeDialog(): void {
    if (!this.employeeCan().create) return;
    const dialogRef = this.dialog.open(AddEmployeeDialogComponent, {
      width: '640px',
      maxWidth: '95vw',
      data: {
        departmentId: this.departmentId || '',
        fromAllEmployees: !this.departmentId
      },
      panelClass: 'custom-dialog-container'
    });

    dialogRef.afterClosed().subscribe(result => {
      if (result) {
        if (this.departmentId) this.loadDepartmentDetails(this.departmentId);
        else this.loadAllEmployees();
      }
    });
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }
}
