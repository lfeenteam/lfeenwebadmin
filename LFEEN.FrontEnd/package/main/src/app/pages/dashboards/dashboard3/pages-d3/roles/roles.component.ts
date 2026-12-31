import { Component, DestroyRef, OnInit, OnDestroy, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CrossTabSyncService } from 'src/app/services/cross-tab-sync.service';
import { isForbiddenError } from '../../utils/transport-error.util';
import { Observable, Subscription, catchError, forkJoin, of } from 'rxjs';
import { CommonModule } from '@angular/common';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DepartmentService } from '../../services/department.service';
import { Department, DepartmentRole } from '../../interfaces/department.model';
import { AddRoleDialogComponent } from '../permissions/components/add-role-dialog/add-role-dialog.component';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from '../team-management/components/delete-confirm-dialog/delete-confirm-dialog.component';
import { extractApiErrorMessage, isRecordGoneError } from '../../utils/api-error.util';
import { resolveBilingualText } from '../../utils/bilingual.util';
import { normalizeSearchText } from '../../utils/search-text.util';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { PermissionService } from '../../services/permission.service';
import { roleCanDelete, roleCanEdit, roleLockMessageKey, roleLockReason } from '../../utils/role-lock.util';
import { ADD_ROLE_PERMISSIONS } from 'src/app/guards/page-access';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { CountUpDirective } from '../../directives/count-up.directive';

interface RoleRow {
  id: string;
  name: string;
  description: string;
  departmentId: string | null;
  departmentName: string;
  isManagerRole: boolean;
  raw: DepartmentRole;
}

@Component({
  selector: 'app-roles',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, FormsModule, RouterModule, TranslateModule, DashboardEmptyComponent, AppPluralPipe, CountUpDirective],
  templateUrl: './roles.component.html',
  styleUrl: './roles.component.scss'
})
export class RolesComponent implements OnInit, OnDestroy {
  private langSub!: Subscription;
  private perms = inject(PermissionService);
  private crossTab = inject(CrossTabSyncService);
  private destroyRef = inject(DestroyRef);
  /**
   * Each action needs its own permission: edit = Roles.Update, delete = Roles.Delete,
   * add = Roles.Create (the role and its permissions go in one request, BUG-4286).
   * Roles.View-only admins just browse (BUG-2739, BUG-4116).
   */
  readonly can = computed(() => this.perms.actions('roles'));
  readonly canAddRole = computed(() => this.perms.hasAll(...ADD_ROLE_PERMISSIONS));

  isLoading = true;
  loadError = false;
  /** The failed load was a 403 — the inline error says "no permission" (BUG-2496). */
  loadForbidden = false;
  deletingId: string | null = null;

  departments: Department[] = [];
  allRoles: RoleRow[] = [];
  roles: RoleRow[] = [];

  /** '' = all, NO_DEPT = roles without a department, otherwise a department id. */
  selectedDeptFilter = '';
  searchQuery = '';
  readonly NO_DEPT = '__none';

  private readonly deptTones = [
    { soft: 'var(--d3-blue-50)', text: 'var(--d3-blue-700)', dot: 'var(--d3-blue-500)' },
    { soft: 'var(--d3-violet-50)', text: 'var(--d3-violet-700)', dot: 'var(--d3-violet-500)' },
    { soft: 'var(--d3-emerald-50)', text: 'var(--d3-emerald-700)', dot: 'var(--d3-emerald-500)' },
    { soft: 'var(--d3-orange-50)', text: 'var(--d3-orange-700)', dot: 'var(--d3-orange-500)' },
    { soft: 'var(--d3-pink-50)', text: 'var(--d3-pink-700)', dot: 'var(--d3-pink-500)' },
    { soft: 'var(--d3-cyan-50)', text: 'var(--d3-cyan-700)', dot: 'var(--d3-cyan-500)' },
  ];

  /** Summary over every loaded role (the API returns them all; paging is client-side). */
  get stats() {
    const withDept = this.allRoles.filter(r => !!r.departmentId);
    return {
      total: this.allRoles.length,
      managers: this.allRoles.filter(r => r.isManagerRole).length,
      departments: new Set(withDept.map(r => r.departmentId)).size,
      noDepartment: this.allRoles.length - withDept.length,
    };
  }

  /** Department chips: all, each department that has roles (with its count), then "no department". */
  get deptChips(): { value: string; label: string; count: number }[] {
    const counts = new Map<string, { label: string; count: number }>();
    for (const r of this.allRoles) {
      if (!r.departmentId) continue;
      const entry = counts.get(r.departmentId) ?? { label: r.departmentName, count: 0 };
      entry.count++;
      counts.set(r.departmentId, entry);
    }
    const chips = [{ value: '', label: this.translate.instant('d3.rolesPage.allDepartments'), count: this.allRoles.length }];
    counts.forEach((v, id) => chips.push({ value: id, label: v.label, count: v.count }));
    const none = this.stats.noDepartment;
    if (none > 0) chips.push({ value: this.NO_DEPT, label: this.translate.instant('d3.rolesPage.noDepartment'), count: none });
    return chips;
  }

  /** How many departments get their own chip; the rest go in the "more departments" menu. */
  readonly visibleDeptCount = 4;

  /** Departments with roles, busiest first (ties keep API order). */
  private get rankedDeptChips(): { value: string; label: string; count: number }[] {
    return this.deptChips
      .filter(c => c.value && c.value !== this.NO_DEPT)
      .map((c, i) => ({ c, i }))
      .sort((a, b) => b.c.count - a.c.count || a.i - b.i)
      .map(x => x.c);
  }

  /** "All", the busiest departments, then "no department" — always one short row. */
  get visibleChips(): { value: string; label: string; count: number }[] {
    const all = this.deptChips;
    const none = all.find(c => c.value === this.NO_DEPT);
    return [all[0], ...this.rankedDeptChips.slice(0, this.visibleDeptCount), ...(none ? [none] : [])];
  }

  get overflowChips(): { value: string; label: string; count: number }[] {
    return this.rankedDeptChips.slice(this.visibleDeptCount);
  }

  /** The selected department when it lives in the overflow menu (its button shows it). */
  get selectedOverflowChip(): { value: string; label: string; count: number } | undefined {
    return this.overflowChips.find(c => c.value === this.selectedDeptFilter);
  }

  /** Stable colour per department, so the same department always reads the same. */
  deptTone(departmentId: string | null): { soft: string; text: string; dot: string } {
    if (!departmentId) return { soft: 'var(--d3-slate-100)', text: 'var(--d3-slate-600)', dot: 'var(--d3-slate-400)' };
    let hash = 0;
    for (let i = 0; i < departmentId.length; i++) hash = (hash * 31 + departmentId.charCodeAt(i)) >>> 0;
    return this.deptTones[hash % this.deptTones.length];
  }

  selectDept(value: string): void {
    this.selectedDeptFilter = value;
    this.applyFilter();
  }

  onSearch(query: string): void {
    this.searchQuery = query;
    this.applyFilter();
  }

  currentPage = 1;
  pageSize = 10;

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.roles.length / this.pageSize));
  }

  get pageNumbers(): number[] {
    return Array.from({ length: this.totalPages }, (_, i) => i + 1);
  }

  get pagedRoles(): RoleRow[] {
    const start = (this.currentPage - 1) * this.pageSize;
    return this.roles.slice(start, start + this.pageSize);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.currentPage = page;
  }

  constructor(
    private router: Router,
    private departmentService: DepartmentService,
    private translate: TranslateService,
    private dialog: MatDialog,
    private toastr: ToastrService
  ) {}

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  ngOnInit(): void {
    this.langSub = this.translate.onLangChange.subscribe(() => this.loadData());
    this.loadData();
    // TAS-3308: a role or department changed in another tab — refresh the list quietly.
    // While a delete of this tab is running, ask instead (it reloads by itself when done).
    this.crossTab.watch({
      entities: ['roles'],
      reload: () => this.refreshForOtherTab(),
      hasUnsavedChanges: () => this.deletingId !== null,
      destroyRef: this.destroyRef,
    });
  }

  /**
   * TAS-3308: the same requests as loadData, without the loader and keeping the department
   * filter, the search and the page (the page steps back only when it no longer exists).
   * A failed refresh keeps the list on screen as it is.
   */
  private refreshForOtherTab(): void {
    if (this.isLoading || this.loadError) return;
    forkJoin({
      roles: this.departmentService.getAllRolesForDropdown(),
      departments: this.optionalDepartments()
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ roles, departments }) => {
          this.departments = departments;
          this.allRoles = roles.map(role => this.toRow(role));
          this.recomputeRoles();
          this.currentPage = Math.min(this.currentPage, this.totalPages);
        },
        error: () => { /* keep the current list */ }
      });
  }

  ngOnDestroy(): void {
    this.langSub?.unsubscribe();
  }

  loadData(): void {
    this.isLoading = true;
    this.loadError = false;
    this.loadForbidden = false;
    forkJoin({
      roles: this.departmentService.getAllRolesForDropdown(),
      departments: this.optionalDepartments()
    }).subscribe({
      next: ({ roles, departments }) => {
        this.departments = departments;
        this.allRoles = roles.map(role => this.toRow(role));
        this.applyFilter();
        this.isLoading = false;
      },
      error: (err) => {
        this.loadForbidden = isForbiddenError(err);
        // Clear the table so a failed load never reads as "no roles yet".
        this.allRoles = [];
        this.roles = [];
        this.isLoading = false;
        this.loadError = true;
      }
    });
  }

  /**
   * BUG-4166: Roles.View doesn't include reading departments (403 without Departments.View).
   * The list doesn't depend on them — each role carries its department's name — so a refused
   * or failed departments read gives an empty list instead of failing the roles with it.
   */
  private optionalDepartments(): Observable<Department[]> {
    return this.departmentService.getAllDepartmentsForDropdown().pipe(catchError(() => of([] as Department[])));
  }

  private toRow(role: DepartmentRole): RoleRow {
    return {
      id: role.id,
      name: resolveBilingualText(this.currentLang, role.nameAr, role.nameEn, role.name),
      description: resolveBilingualText(this.currentLang, role.descriptionAr, role.descriptionEn, role.description),
      departmentId: role.departmentId,
      departmentName: role.departmentId
        ? resolveBilingualText(this.currentLang, role.departmentNameAr, role.departmentNameEn, role.departmentName)
        : '',
      isManagerRole: role.isManagerRole,
      raw: role
    };
  }

  private recomputeRoles(): void {
    const dept = this.selectedDeptFilter;
    // «خدمة العملاء» also finds «خدمه العملاء» (BUG-4363).
    const q = normalizeSearchText(this.searchQuery);
    this.roles = this.allRoles.filter(r =>
      (!dept || (dept === this.NO_DEPT ? !r.departmentId : r.departmentId === dept)) &&
      (!q || normalizeSearchText(r.name).includes(q) || normalizeSearchText(r.description).includes(q)));
  }

  applyFilter(): void {
    this.recomputeRoles();
    this.currentPage = 1;
  }

  openAddRole(): void {
    if (!this.canAddRole()) return;
    this.router.navigate([`/${this.currentLang}/d3/roles/add`]);
  }

  viewPermissions(role: RoleRow): void {
    this.router.navigate([this.currentLang, 'd3', 'roles', role.id]);
  }

  /**
   * MatDialog restores focus to whatever was focused when it opened. Opened straight from a
   * mat-menu item, that item is gone by the time the dialog closes, so focus lands on <body>;
   * put it back on the row's «خيارات الدور» button instead (BUG-3417, same as BUG-3102).
   */
  private restoreFocusTo(trigger?: HTMLElement): void {
    const active = document.activeElement;
    if (trigger?.isConnected && (!active || active === document.body)) {
      trigger.focus();
    }
  }

  /** BUG-4472: «تعديل» — needs Roles.Update and a role the server lets you change. */
  canEditRow(role: RoleRow): boolean {
    return this.can().update && roleCanEdit(role.raw);
  }

  /** BUG-4472: «حذف» — needs Roles.Delete and a role the server lets you delete. */
  canDeleteRow(role: RoleRow): boolean {
    return this.can().delete && roleCanDelete(role.raw);
  }

  /** BUG-4472: why the role is read-only (SuperAdmin / your own role), or null. */
  lockKey(role: RoleRow): string | null {
    return roleLockMessageKey(roleLockReason(role.raw));
  }

  editRole(role: RoleRow, trigger?: HTMLElement): void {
    if (!this.canEditRow(role)) return;
    const ref = this.dialog.open(AddRoleDialogComponent, {
      width: '560px',
      maxWidth: '600px',
      maxHeight: '100vh',
      panelClass: 'role-dialog-panel',
      ariaLabelledBy: 'add-role-dialog-title',
      data: { departmentId: role.departmentId, role: role.raw, deptName: role.departmentName }
    });
    ref.afterClosed().subscribe(result => {
      this.restoreFocusTo(trigger);
      if (!result) return;
      const index = this.allRoles.findIndex(r => r.id === role.id);
      if (index !== -1) {
        this.allRoles[index] = this.toRow({ ...role.raw, ...result });
        this.recomputeRoles();
        if (this.currentPage > this.totalPages) {
          this.currentPage = this.totalPages;
        }
      }
    });
  }

  deleteRole(role: RoleRow, trigger?: HTMLElement): void {
    if (!this.canDeleteRow(role)) return;
    this.departmentService.getEmployeeCountForRole(role.id).subscribe({
      next: (count) => this.confirmDeleteRole(role, count, trigger),
      error: () => this.confirmDeleteRole(role, 0, trigger)
    });
  }

  private confirmDeleteRole(role: RoleRow, employeeCount: number, trigger?: HTMLElement): void {
    // The API refuses to delete a role that still has employees (RoleHasAssignedEmployees),
    // so explain that instead of offering a delete that can never succeed.
    if (employeeCount > 0) {
      this.dialog.open(DeleteConfirmDialogComponent, {
        width: '440px',
        data: {
          title: this.translate.instant('d3.toast.deleteRoleBlockedTitle'),
          message: translatePlural(this.translate, 'd3.toast.deleteRoleMessageWithEmployees', employeeCount),
          tone: 'warning',
          confirmLabel: 'common.close',
          hideCancel: true
        },
        panelClass: 'custom-confirm-dialog',
        ...DELETE_CONFIRM_A11Y
      }).afterClosed().subscribe(() => this.restoreFocusTo(trigger));
      return;
    }

    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      width: '440px',
      data: {
        title: this.translate.instant('d3.toast.deleteRoleTitle'),
        message: this.translate.instant('d3.toast.deleteRoleMessage')
      },
      panelClass: 'custom-confirm-dialog',
      ...DELETE_CONFIRM_A11Y
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      // Delete already worked only because the count request let the menu close first; don't rely on that.
      this.restoreFocusTo(trigger);
      if (!confirmed) return;
      this.deletingId = role.id;
      this.departmentService.deleteRole(role.id).subscribe({
        next: () => {
          this.deletingId = null;
          this.toastr.success(this.translate.instant('d3.toast.deleteRoleSuccess'));
          this.loadData();
        },
        error: (err) => {
          this.deletingId = null;
          // BUG-4375: deleted from another tab — refresh so the row goes away.
          if (isRecordGoneError(err)) {
            this.toastr.error(this.translate.instant('d3.toast.roleGone'));
            this.loadData();
            return;
          }
          this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.toast.deleteError')));
          // TAS-3649: a concurrent change (409): nothing was deleted — reload so the list is current.
          if (err?.status === 409) this.loadData();
        }
      });
    });
  }
}
