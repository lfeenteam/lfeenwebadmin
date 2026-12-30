import { ChangeDetectorRef, Component, ElementRef, HostListener, OnInit, OnDestroy, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { HasUnsavedChanges } from 'src/app/guards/unsaved-changes.guard';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { EMPTY, forkJoin, merge, Observable, Subject, Subscription } from 'rxjs';
import { switchMap, map, catchError, distinctUntilChanged, tap } from 'rxjs/operators';
import { DepartmentService } from '../../../services/department.service';
import { Department, PermissionGroup, RolePayload, RolePermission } from '../../../interfaces/department.model';
import { actionErrorMessage, extractApiErrorMessage } from '../../../utils/api-error.util';
import { fallbackOnForbidden } from '../../../utils/transport-error.util';
import { resolveBilingualText } from '../../../utils/bilingual.util';
import { resolveTransitiveImpliedIds } from '../../../utils/permission-graph.util';
import { buildPermissionTree, PermissionTreeGroup } from '../../../utils/permission-tree.util';
import { PageBreadcrumbTrailService } from '../../../services/page-breadcrumb-trail.service';
import { applyRoleNameServerError, RoleNameField } from '../../../utils/role-error.util';
import { roleNameValidators, trimRoleText } from '../../../utils/role-name.validators';
import { focusFirstInvalid } from 'src/app/utils/focus-first-invalid.util';
import {
  PermissionTreeComponent,
  PermissionGroupAction,
  SelectablePermission
} from '../components/permission-tree/permission-tree.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { FieldErrorDirective } from '../../../directives/field-error.directive';
import { LoginService } from '../../../services/login/login.service';
import { hasPermission } from 'src/app/guards/page-access';
import {
  GRANT_CROSS_DOMAIN_PERMISSION, ROLE_PERMISSIONS_FIELDS, apiFieldMessage, domainBlockingSide, selectedSide
} from '../../../utils/permission-domain.util';

type PermissionRow = SelectablePermission;
type PermissionGroupSection = PermissionTreeGroup<PermissionRow>;

@Component({
  selector: 'app-add-role',
  standalone: true,
  imports: [
    CommonModule, MaterialModule, TablerIconsModule, ReactiveFormsModule, RouterModule, TranslateModule,
    PermissionTreeComponent,
    AppPluralPipe,
    FieldErrorDirective
  ],
  templateUrl: './add-role.component.html',
  styleUrl: './add-role.component.scss'
})
export class AddRoleComponent implements OnInit, OnDestroy, HasUnsavedChanges {
  private readonly subs = new Subscription();
  private readonly dialog = inject(MatDialog);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Set once the role is created, so leaving afterwards doesn't ask about unsaved changes. */
  private saved = false;
  /** Reload for the same department (retry, language change) — keeps the picked permissions. */
  private readonly reload$ = new Subject<void>();
  deptId: string | null = null;
  deptName = '';
  deptEnglishName = '';
  employeeCount = 0;

  roleForm: FormGroup;
  showNameSecondary = false;
  showDescSecondary = false;

  permissions: PermissionRow[] = [];
  groupedPermissions: PermissionGroupSection[] = [];
  isLoadingPerms = true;
  permsLoadError = false;
  isSubmitting = false;
  /** Set once save is attempted with no permission selected; the hint hides again as soon as one is picked. */
  noPermsError = false;

  private readonly login = inject(LoginService);
  /** TAS-3649: Roles.GrantCrossDomain — the only admins who see the Host/Ride exemption switch here. */
  readonly canGrantCrossDomain = hasPermission(this.login.permissions(), GRANT_CROSS_DOMAIN_PERMISSION);
  /** TAS-3649: the server refused the picked permissions (Host and Ride together); shown above the list. */
  domainPermsError: string | null = null;
  /** TAS-3649: the server refused the exemption switch; shown under it. */
  crossDomainError: string | null = null;
  allowsBothDomains = false;

  departments: Department[] = [];

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  constructor(
    private fb: FormBuilder,
    private route: ActivatedRoute,
    private router: Router,
    private departmentService: DepartmentService,
    private translate: TranslateService,
    private toastr: ToastrService,
    private pageBreadcrumbTrail: PageBreadcrumbTrailService
  ) {
    this.roleForm = this.fb.group({
      nameAr: [''],
      nameEn: [''],
      descriptionAr: [''],
      descriptionEn: [''],
      isManagerRole: [false],
      departmentId: ['']
    });
  }

  private updateValidators(): void {
    const nameAr = this.roleForm.get('nameAr')!;
    const nameEn = this.roleForm.get('nameEn')!;
    // BUG-5270: a name of spaces only is "required", and the length is counted without the spaces.
    if (this.currentLang === 'ar') {
      nameAr.setValidators(roleNameValidators());
      nameEn.clearValidators();
    } else {
      nameEn.setValidators(roleNameValidators());
      nameAr.clearValidators();
    }
    nameAr.updateValueAndValidity();
    nameEn.updateValueAndValidity();
  }

  ngOnInit(): void {
    this.updateValidators();

    // The component is reused when only the department id in the URL changes (address bar,
    // back/forward), so follow the URL instead of reading the id once from the snapshot.
    const params$ = this.route.paramMap.pipe(
      map(p => p.get('id')),
      distinctUntilChanged(),
      tap(deptId => {
        this.deptId = deptId;
        this.resetState();
      }),
      map(() => false)
    );

    this.subs.add(
      merge(
        params$,
        this.reload$.pipe(map(() => true)),
        this.translate.onLangChange.pipe(
          tap(() => this.updateValidators()),
          map(() => true)
        )
      )
        // A newer department cancels the previous requests, so a late answer never lands on the new one.
        .pipe(switchMap(keepSelection => this.loadData(keepSelection)))
        .subscribe()
    );
  }

  /** Clears everything tied to the previous department so a new role starts clean. */
  private resetState(): void {
    this.deptName = '';
    this.deptEnglishName = '';
    this.employeeCount = 0;
    this.departments = [];
    this.permissions = [];
    this.groupedPermissions = [];
    this.noPermsError = false;
    this.domainPermsError = null;
    this.crossDomainError = null;
    this.allowsBothDomains = false;
    this.showNameSecondary = false;
    this.showDescSecondary = false;
    this.roleForm.reset({
      nameAr: '',
      nameEn: '',
      descriptionAr: '',
      descriptionEn: '',
      isManagerRole: false,
      departmentId: ''
    });
    this.isLoadingPerms = true;
    this.permsLoadError = false;
    this.pageBreadcrumbTrail.clear();
  }

  private loadData(keepSelection: boolean): Observable<unknown> {
    const deptId = this.deptId;
    const selectedIds = new Set(
      keepSelection
        ? this.permissions.filter(permission => permission.selected).map(permission => permission.id)
        : []
    );

    this.isLoadingPerms = true;
    this.permsLoadError = false;
    // BUG-4286: Roles.Create now reads the permission catalog. The groups and the departments
    // dropdown are side reads: an admin refused one of them (403) still gets the form — the tree
    // lists every permission under "ungrouped", and the role is saved as a general one.
    return forkJoin({
      perms: this.departmentService.getPermissions(),
      groups: this.departmentService.getAllPermissionGroupsForDropdown().pipe(fallbackOnForbidden<PermissionGroup[]>([])),
      ...(deptId
        ? { dept: this.departmentService.getDepartmentById(deptId) }
        : { allDepts: this.departmentService.getAllDepartmentsForDropdown().pipe(fallbackOnForbidden<Department[]>([])) })
    }).pipe(
      tap((res: any) => {
        this.permissions = (res.perms as RolePermission[]).map(permission => ({
          ...permission,
          selected: selectedIds.has(permission.id)
        }));
        this.buildGroups((res.groups as PermissionGroup[]) ?? []);
        if (res.dept) {
          this.deptName = res.dept.nameAr ?? res.dept.name ?? '';
          this.deptEnglishName = res.dept.nameEn ?? res.dept.name ?? '';
          this.employeeCount = res.dept.employeeCount;
          const lang = this.currentLang;
          this.pageBreadcrumbTrail.set([
            {
              label: lang === 'ar' ? this.deptName : this.deptEnglishName,
              translate: false,
              route: ['/', lang, 'd3', 'permissions', deptId ?? '']
            }
          ]);
        }
        if (res.allDepts) {
          this.departments = res.allDepts;
        }
        this.isLoadingPerms = false;
      }),
      catchError(err => {
        // e.g. a department id that doesn't exist (400) — show the error, never the previous department
        this.deptName = '';
        this.deptEnglishName = '';
        this.employeeCount = 0;
        this.permissions = [];
        this.groupedPermissions = [];
        this.pageBreadcrumbTrail.clear();
        this.isLoadingPerms = false;
        this.permsLoadError = true;
        this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.addRolePage.loadError')));
        return EMPTY;
      })
    );
  }

  retryLoad(): void {
    this.reload$.next();
  }

  get selectedCount(): number {
    return this.permissions.filter(p => p.selected).length;
  }

  // ── Live summary panel ──

  get summaryName(): string {
    return (this.roleForm.get(this.primaryNameField)?.value ?? '').trim();
  }

  /** The department the role will belong to: the scoped one, or the one picked in the form. */
  get summaryDept(): string {
    if (this.deptId) return this.currentLang === 'ar' ? this.deptName : (this.deptEnglishName || this.deptName);
    const id = this.roleForm.get('departmentId')?.value;
    const dept = id ? this.departments.find(d => d.id === id) : null;
    if (!dept) return '';
    return (this.currentLang === 'ar' ? (dept.nameAr ?? dept.name) : (dept.nameEn ?? dept.name)) ?? '';
  }

  get summaryIsManager(): boolean {
    return !!this.roleForm.get('isManagerRole')?.value;
  }

  /** The compact switch writes the same form control the old slide toggle used. */
  toggleManager(): void {
    const control = this.roleForm.get('isManagerRole');
    control?.setValue(!control.value);
    control?.markAsDirty();
  }

  /** TAS-3649: only admins holding Roles.GrantCrossDomain see (and so can use) this switch. */
  toggleCrossDomain(): void {
    if (!this.canGrantCrossDomain) return;
    this.allowsBothDomains = !this.allowsBothDomains;
    this.roleForm.markAsDirty();
    this.crossDomainError = null;
    // The exemption may be exactly what the refused permissions needed.
    if (this.allowsBothDomains) this.domainPermsError = null;
  }

  get selectedPercent(): number {
    return this.permissions.length ? (this.selectedCount / this.permissions.length) * 100 : 0;
  }

  /** Top-level groups that have at least one selected permission, with how many. */
  get selectedByGroup(): { id: string; name: string; count: number }[] {
    return this.groupedPermissions
      .map(g => ({ id: g.id, name: g.name, count: g.allPerms.filter(p => p.selected).length }))
      .filter(g => g.count > 0);
  }

  get primaryNameField(): RoleNameField {
    return this.currentLang === 'ar' ? 'nameAr' : 'nameEn';
  }

  get secondaryNameField(): RoleNameField {
    return this.currentLang === 'ar' ? 'nameEn' : 'nameAr';
  }

  nameInvalid(field: RoleNameField): boolean {
    const c = this.roleForm.get(field);
    return !!(c?.invalid && c?.touched);
  }

  /** Server message (e.g. duplicate name) wins over the local "required" text. */
  nameError(field: RoleNameField): string {
    const c = this.roleForm.get(field);
    const server = c?.getError('serverError');
    if (server) return server;
    return c?.hasError('required') || c?.hasError('minlength')
      ? this.translate.instant('d3.addRolePage.validation.nameRequired')
      : '';
  }

  get allPermissionsSelected(): boolean {
    return this.permissions.length > 0 && this.permissions.every(p => p.selected);
  }

  toggleSelectAll(): void {
    const selectAll = !this.allPermissionsSelected;
    this.domainPermsError = null;
    if (!selectAll) {
      this.permissions.forEach(p => p.selected = false);
      return;
    }
    // TAS-3649: "select all" never mixes Host and Ride unless the role is exempt.
    this.warnSkipped(this.selectAllowed(this.permissions));
  }

  // ── Host / Ride (TAS-3649) ──

  /** Arrow function so the tree component can call it with this page as `this`. */
  readonly domainBlockedBy = (perm: PermissionRow): 'Host' | 'Ride' | null =>
    domainBlockingSide(perm, this.permissions.filter(p => p.selected), this.allowsBothDomains);

  /** Ticks each permission (and what it implies) unless it would mix Host and Ride; returns the skipped ones. */
  private selectAllowed(perms: PermissionRow[]): PermissionRow[] {
    const skipped: PermissionRow[] = [];
    for (const p of perms) {
      if (p.selected) continue;
      if (this.domainBlockedBy(p)) { skipped.push(p); continue; }
      this.togglePermission(p, true);
    }
    return skipped;
  }

  private warnSkipped(skipped: PermissionRow[]): void {
    if (!skipped.length) return;
    const blockedBy = this.domainBlockedBy(skipped[0]);
    if (!blockedBy) return;
    this.toastr.warning(this.translate.instant('d3.permissionDomain.skipped', {
      current: this.translate.instant(`d3.permissionDomain.${blockedBy.toLowerCase()}`),
      other: this.translate.instant(`d3.permissionDomain.${blockedBy === 'Host' ? 'ride' : 'host'}`)
    }));
  }

  /** Top-level groups, each holding its sub-groups. */
  private buildGroups(groups: PermissionGroup[]): void {
    this.groupedPermissions = buildPermissionTree(
      this.permissions,
      groups,
      this.currentLang,
      this.translate.instant('d3.addRolePage.ungrouped')
    );
  }

  /**
   * Group actions (the group checkbox and its quick links) cover the group and its sub-groups:
   * all = pick everything, none = clear, base = keep only the base (view) permissions.
   */
  applyGroupAction({ group, action }: PermissionGroupAction): void {
    this.domainPermsError = null;
    const perms = group.allPerms;
    const keep = action === 'all' ? perms : action === 'base' ? perms.filter(p => p.isBase === true) : [];
    // TAS-3649: never mixes Host and Ride; what can't be added stays off and is named once.
    this.warnSkipped(this.selectAllowed(keep));

    // Clear the rest, dependents before what they depend on; anything still needed by a
    // permission outside the group stays on and is named in one combined warning.
    const pending = new Set(perms.filter(p => p.selected && !keep.includes(p)));
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of [...pending]) {
        if (this.blockingDependents(p).length === 0) {
          p.selected = false;
          pending.delete(p);
          changed = true;
        }
      }
    }
    if (pending.size > 0) {
      this.toastr.warning(
        this.translate.instant('d3.addRolePage.dependencyBlocked', {
          names: [...pending].map(p => this.permDisplayName(p)).join(this.currentLang === 'en' ? ', ' : '، ')
        })
      );
    }
  }

  private impliedIdsOf(permId: string): Set<string> {
    return resolveTransitiveImpliedIds(permId, id => this.permissions.find(p => p.id === id)?.impliedPermissionIds);
  }

  /** Currently-selected permissions that transitively require `perm`. */
  private blockingDependents(perm: PermissionRow): PermissionRow[] {
    return this.permissions.filter(
      p => p.selected && p.id !== perm.id && this.impliedIdsOf(p.id).has(perm.id)
    );
  }

  /** A selected permission that another selected permission depends on — can't be turned off directly. */
  /** Arrow function so the tree component can call it with this page as `this`. */
  readonly isLocked = (perm: PermissionRow): boolean =>
    perm.selected && this.blockingDependents(perm).length > 0;

  permDisplayName(perm: PermissionRow): string {
    return resolveBilingualText(this.currentLang, perm.nameAr, perm.nameEn, perm.name);
  }

  togglePermission(perm: PermissionRow, checked: boolean): void {
    // TAS-3649: the refusal was about the old pick; it goes away once the admin changes it.
    this.domainPermsError = null;
    if (checked) {
      if (this.domainBlockedBy(perm)) {
        this.warnSkipped([perm]);
        return;
      }
      perm.selected = true;
      this.impliedIdsOf(perm.id).forEach(id => {
        const implied = this.permissions.find(p => p.id === id);
        if (implied) implied.selected = true;
      });
      return;
    }

    const dependents = this.blockingDependents(perm);
    if (dependents.length > 0) {
      this.toastr.warning(
        this.translate.instant('d3.addRolePage.dependencyBlocked', {
          names: dependents.map(d => this.permDisplayName(d)).join(this.currentLang === 'en' ? ', ' : '، ')
        })
      );
      return;
    }
    perm.selected = false;
  }

  private get backRoute(): string {
    return this.deptId
      ? `/${this.currentLang}/d3/permissions/${this.deptId}`
      : `/${this.currentLang}/d3/roles`;
  }

  save(): void {
    // Never create a role while the department behind the URL isn't loaded (or doesn't exist)
    if (this.isSubmitting || this.isLoadingPerms || this.permsLoadError) return;

    if (this.roleForm.invalid) {
      this.roleForm.markAllAsTouched();
      // BUG-5270: focus the wrong field, so its label and the reason are read out.
      focusFirstInvalid(this.cdr, this.host.nativeElement);
      this.toastr.warning(
        this.translate.instant('d3.toast.fillRequired')
      );
      return;
    }

    // The API accepts a role with no permissions, but a new role with none is useless.
    if (this.selectedCount === 0) {
      this.noPermsError = true;
      this.toastr.warning(this.translate.instant('d3.addRolePage.validation.permissionsRequired'));
      return;
    }

    // TAS-3649: Host and Ride picked together (the exemption was switched off afterwards) — the API
    // would refuse it; say so here.
    if (!this.allowsBothDomains && selectedSide(this.permissions.filter(p => p.selected)) === 'mixed') {
      this.domainPermsError = this.translate.instant('d3.permissionDomain.mixedRefused');
      return;
    }

    this.isSubmitting = true;
    const v = this.roleForm.value;
    // Pin the department shown when save was pressed; the URL may change while the request runs.
    const deptId = this.deptId;
    const backRoute = this.backRoute;

    // BUG-5270: sent without the spaces around them, so a blank other-language field is never
    // copied over as "   ".
    const nameAr = trimRoleText(v.nameAr), nameEn = trimRoleText(v.nameEn);
    const descriptionAr = trimRoleText(v.descriptionAr), descriptionEn = trimRoleText(v.descriptionEn);

    const payload: RolePayload = {
      nameAr: nameAr || nameEn,
      nameEn: nameEn || nameAr,
      descriptionAr: descriptionAr || descriptionEn,
      descriptionEn: descriptionEn || descriptionAr,
      isManagerRole: v.isManagerRole,
      ...((deptId || v.departmentId) ? { departmentId: deptId || v.departmentId } : {}),
      // BUG-4286: the role and its permissions are created in one request, under Roles.Create alone.
      // The old second call (POST roles/{id}/permissions/bulk) needed Roles.Update and could leave
      // an empty role behind when it failed. Either the whole role is saved, or nothing is.
      permissionIds: this.permissions.filter(p => p.selected).map(p => p.id),
      // TAS-3649: sent only when switched on; otherwise the request is exactly as before.
      ...(this.allowsBothDomains ? { allowsBothDomains: true } : {})
    };

    this.domainPermsError = null;
    this.crossDomainError = null;
    this.departmentService.createRole(payload).subscribe({
      next: () => {
        this.isSubmitting = false;
        this.saved = true;
        this.toastr.success(this.translate.instant('d3.toast.addRoleSuccess'));
        // Only leave the page if it still shows the department the role was created in
        if (deptId === this.deptId) this.router.navigate([backRoute]);
      },
      error: (err) => {
        this.isSubmitting = false;
        // BUG-3836: a 403 without a message reads "no permission", not "error saving".
        if (deptId !== this.deptId) {
          this.toastr.error(actionErrorMessage(err, this.translate, 'd3.toast.saveError'));
          return;
        }
        const field = applyRoleNameServerError(err, this.roleForm);
        if (field && field !== this.primaryNameField) this.showNameSecondary = true;
        // TAS-3649: Host and Ride permissions picked together, or the exemption refused.
        this.domainPermsError = apiFieldMessage(err, ...ROLE_PERMISSIONS_FIELDS);
        this.crossDomainError = apiFieldMessage(err, 'allowsBothDomains');
        this.toastr.error(actionErrorMessage(err, this.translate, 'd3.toast.saveError'));
      }
    });
  }

  cancel(): void {
    this.router.navigate([this.backRoute]);
  }

  // ── Unsaved changes (BUG-3638) ──
  /** Anything typed in the form, or any permission picked, that hasn't been saved yet. */
  hasUnsavedChanges(): boolean {
    return !this.saved && (this.roleForm.dirty || this.selectedCount > 0);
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

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    this.pageBreadcrumbTrail.clear();
  }
}
