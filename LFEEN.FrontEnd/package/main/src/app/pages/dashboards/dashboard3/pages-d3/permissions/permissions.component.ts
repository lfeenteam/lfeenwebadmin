import { Component, DestroyRef, OnInit, OnDestroy, computed, inject } from '@angular/core';
import { Subject, Subscription, combineLatest, forkJoin, of } from 'rxjs';
import { catchError, startWith, switchMap } from 'rxjs/operators';
import { CommonModule } from '@angular/common';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { DepartmentService } from '../../services/department.service';
import { DepartmentManager, DepartmentRole } from '../../interfaces/department.model';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AddRoleDialogComponent } from './components/add-role-dialog/add-role-dialog.component';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from '../team-management/components/delete-confirm-dialog/delete-confirm-dialog.component';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { resolveBilingualText } from '../../utils/bilingual.util';
import { extractApiErrorMessage, isRecordGoneError } from '../../utils/api-error.util';
import { PermissionService } from '../../services/permission.service';
import { roleCanDelete, roleCanEdit, roleLockMessageKey, roleLockReason } from '../../utils/role-lock.util';
import { ADD_ROLE_PERMISSIONS } from 'src/app/guards/page-access';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { CrossTabSyncService } from 'src/app/services/cross-tab-sync.service';

interface RoleRow {
  id: string;
  name: string;
  description: string;
  icon: string;
  isManagerRole: boolean;
  raw: DepartmentRole;
}

@Component({
  selector: 'app-permissions',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, FormsModule, RouterModule, TranslateModule, AppPluralPipe, DashboardEmptyComponent],
  templateUrl: './permissions.component.html',
  styleUrl: './permissions.component.scss'
})
export class PermissionsComponent implements OnInit, OnDestroy {
  private dataSub!: Subscription;
  private perms = inject(PermissionService);
  /**
   * Edit = Roles.Update, delete = Roles.Delete, add = Roles.Create — the role and its
   * permissions go in one request (BUG-2739, BUG-4116, BUG-4286).
   */
  readonly can = computed(() => this.perms.actions('roles'));
  readonly canAddRole = computed(() => this.perms.hasAll(...ADD_ROLE_PERMISSIONS));
  deptId: string | null = null;
  deptName = '';
  deptEnglishName = '';
  deptDescAr = '';
  deptDescEn = '';
  managers: DepartmentManager[] = [];
  /** null = not loaded — shown as "—", never as 0 employees. */
  employeeCount: number | null = null;
  isLoading = true;
  /** The department or its roles failed to load (5xx / network / 403) — nothing on screen is real data. */
  loadError = false;
  loadForbidden = false;
  notFound = false;
  deletingId: string | null = null;

  roles: RoleRow[] = [];

  /** Retry button: re-runs the load for the current department. */
  private reload$ = new Subject<void>();

  /** The page is showing a department that actually loaded. */
  get loaded(): boolean {
    return !this.isLoading && !this.loadError && !this.notFound;
  }

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private departmentService: DepartmentService,
    private translate: TranslateService,
    private dialog: MatDialog,
    private toastr: ToastrService,
    private pageTitleOverride: PageTitleOverrideService
  ) {
    // TAS-3308: a role (or the department) changed in another tab — reload this department.
    // While a delete of this tab is running, ask instead (it reloads by itself when done).
    inject(CrossTabSyncService).watch({
      entities: ['roles'],
      reload: () => this.reload$.next(),
      hasUnsavedChanges: () => this.deletingId !== null,
      destroyRef: inject(DestroyRef),
    });
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  // A failed request must not look like an empty department (no name, 0 employees, no roles —
  // BUG-3352): any failure shows the error state with a retry instead of the page's data.
  ngOnInit(): void {
    this.dataSub = combineLatest([
      this.route.paramMap,
      this.translate.onLangChange.pipe(startWith(null)),
      this.reload$.pipe(startWith(undefined))
    ]).pipe(
      switchMap(([params]) => {
        const id = params.get('id');
        // Another department: drop the previous one's data so none of it can stay on screen.
        if (id !== this.deptId) this.resetDepartment();
        this.deptId = id;
        this.loadError = false;
        this.loadForbidden = false;
        this.notFound = false;
        if (!id) {
          this.isLoading = false;
          this.notFound = true;
          return of(null);
        }

        this.isLoading = true;
        return forkJoin({
          department: this.departmentService.getDepartmentById(id),
          roles: this.departmentService.getDepartmentRoles(id)
        }).pipe(
          catchError((err: unknown) => {
            const status = (err as { status?: number })?.status;
            this.resetDepartment();
            this.notFound = status === 404;
            this.loadError = !this.notFound;
            this.loadForbidden = status === 403;
            return of(null);
          })
        );
      })
    ).subscribe(result => {
      this.isLoading = false;
      if (!result) return;

      const dept = result.department;
      this.deptName = resolveBilingualText('ar', dept.nameAr, dept.nameEn, dept.name);
      this.deptEnglishName = resolveBilingualText('en', dept.nameAr, dept.nameEn, dept.name);
      this.deptDescAr = dept.descriptionAr ?? '';
      this.deptDescEn = dept.descriptionEn ?? '';
      this.managers = dept.managers?.length
        ? dept.managers
        : (dept.managerFullName ? [{ id: '', fullName: dept.managerFullName, avatar: dept.managerAvatar }] : []);
      this.employeeCount = typeof dept.employeeCount === 'number' ? dept.employeeCount : null;
      this.pageTitleOverride.set(this.currentLang === 'ar' ? this.deptName : this.deptEnglishName);

      this.roles = (result.roles ?? []).map(role => this.mapRoleRow(role));
    });
  }

  retryLoad(): void {
    this.reload$.next();
  }

  private resetDepartment(): void {
    this.deptName = '';
    this.deptEnglishName = '';
    this.deptDescAr = '';
    this.deptDescEn = '';
    this.managers = [];
    this.employeeCount = null;
    this.roles = [];
    this.pageTitleOverride.clear();
  }

  ngOnDestroy(): void {
    this.dataSub?.unsubscribe();
    this.pageTitleOverride.clear();
  }

  private mapRoleRow(role: DepartmentRole): RoleRow {
    return {
      id: role.id,
      name: resolveBilingualText(this.currentLang, role.nameAr, role.nameEn, role.name),
      description: resolveBilingualText(this.currentLang, role.descriptionAr, role.descriptionEn, role.description),
      icon: 'user-circle',
      isManagerRole: role.isManagerRole,
      raw: role
    };
  }

  /**
   * After a delete. If the refresh fails the deleted role is still dropped from the list
   * (the delete itself succeeded), so the table never keeps showing it.
   */
  private refreshRoles(deletedId?: string): void {
    if (!this.deptId) return;
    const id = this.deptId;
    this.departmentService.getDepartmentRoles(id).subscribe({
      next: (roles) => {
        if (id !== this.deptId) return;
        this.roles = roles.map(role => this.mapRoleRow(role));
      },
      error: () => {
        if (id !== this.deptId) return;
        if (deletedId) this.roles = this.roles.filter(r => r.id !== deletedId);
      }
    });
  }

openAddRoleDialog(): void {
  if (!this.canAddRole()) return;
  this.router.navigate([`/${this.translate.currentLang || 'ar'}/d3/permissions/${this.deptId}/add-role`]);
}

viewPermissions(role: RoleRow): void {
  const lang = this.translate.currentLang || 'ar';
  this.router.navigate([lang, 'd3', 'permissions', this.deptId, 'role', role.id]);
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

editRole(role: RoleRow): void {
  if (!this.canEditRow(role)) return;
  const ref = this.dialog.open(AddRoleDialogComponent, {
    width: '560px',
    maxWidth: '600px',
    maxHeight: '100vh',
    panelClass: 'role-dialog-panel',
    ariaLabelledBy: 'add-role-dialog-title',
    data: { departmentId: this.deptId, role: role.raw, deptName: this.currentLang === 'ar' ? this.deptName : this.deptEnglishName }
  });
  ref.afterClosed().subscribe(result => {
    if (result) {
      const roleIndex = this.roles.findIndex(r => r.id === role.id);
      if (roleIndex !== -1) {
        this.roles[roleIndex] = this.mapRoleRow({ ...role.raw, ...result });
      }
    }
  });
}


  deleteRole(role: RoleRow): void {
    if (!this.canDeleteRow(role)) return;
    this.departmentService.getEmployeeCountForRole(role.id).subscribe({
      next: (count) => this.confirmDeleteRole(role, count),
      error: () => this.confirmDeleteRole(role, 0)
    });
  }

  private confirmDeleteRole(role: RoleRow, employeeCount: number): void {
    // The API refuses to delete a role that still has employees (RoleHasAssignedEmployees),
    // so explain that instead of offering a delete that can never succeed.
    if (employeeCount > 0) {
      this.dialog.open(DeleteConfirmDialogComponent, {
        ...DELETE_CONFIRM_A11Y,
        width: '440px',
        data: {
          title: this.translate.instant('d3.toast.deleteRoleBlockedTitle'),
          message: translatePlural(this.translate, 'd3.toast.deleteRoleMessageWithEmployees', employeeCount),
          tone: 'warning',
          confirmLabel: 'common.close',
          hideCancel: true
        },
        panelClass: 'custom-confirm-dialog'
      });
      return;
    }

    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      ...DELETE_CONFIRM_A11Y,
      width: '440px',
      data: {
        title: this.translate.instant('d3.toast.deleteRoleTitle'),
        message: this.translate.instant('d3.toast.deleteRoleMessage')
      },
      panelClass: 'custom-confirm-dialog'
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;
      this.deletingId = role.id;
      this.departmentService.deleteRole(role.id).subscribe({
        next: () => {
          this.deletingId = null;
          this.toastr.success(
            this.translate.instant('d3.toast.deleteRoleSuccess')
          );
          this.refreshRoles(role.id);
        },
        error: (err) => {
          this.deletingId = null;
          // BUG-4375: deleted from another tab — refresh (refreshRoles drops it even if that fails).
          if (isRecordGoneError(err)) {
            this.toastr.error(this.translate.instant('d3.toast.roleGone'));
            this.refreshRoles(role.id);
            return;
          }
          this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.toast.deleteError')));
          // TAS-3649: a concurrent change (409): nothing was deleted — refresh so the list is current.
          if (err?.status === 409) this.refreshRoles();
        }
      });
    });
  }
}
