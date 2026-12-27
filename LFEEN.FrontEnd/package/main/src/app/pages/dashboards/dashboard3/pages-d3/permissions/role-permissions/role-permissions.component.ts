import { Component, DestroyRef, HostListener, OnInit, OnDestroy, computed, inject, signal } from '@angular/core';
import { CrossTabSyncService } from 'src/app/services/cross-tab-sync.service';
import { HasUnsavedChanges } from 'src/app/guards/unsaved-changes.guard';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { EMPTY, forkJoin, merge, Observable, of, Subject, Subscription } from 'rxjs';
import { catchError, distinctUntilChanged, map, switchMap, tap } from 'rxjs/operators';
import {
  DepartmentService,
  conflictMessage,
  isConcurrencyConflict,
  readConcurrencyStamp,
  readPermissionsVersion
} from '../../../services/department.service';
import {
  ROLE_PERMISSIONS_FIELDS, apiFieldMessage, domainBlockingSide, readAllowsBothDomains, selectedSide
} from '../../../utils/permission-domain.util';
import { roleCanEdit, roleLockMessageKey, roleLockReason } from '../../../utils/role-lock.util';
import { Department, DepartmentManager, PermissionGroup, RolePermission } from '../../../interfaces/department.model';
import { fallbackOnForbidden } from '../../../utils/transport-error.util';
import { PageTitleOverrideService } from '../../../services/page-title-override.service';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { actionErrorMessage, extractApiErrorMessage } from '../../../utils/api-error.util';
import { resolveBilingualText } from '../../../utils/bilingual.util';
import { resolveTransitiveImpliedIds } from '../../../utils/permission-graph.util';
import { buildPermissionTree, PermissionTreeGroup } from '../../../utils/permission-tree.util';
import { MatDialog } from '@angular/material/dialog';
import { PermissionService } from '../../../services/permission.service';
import {
  OfferConfirmDialogComponent,
  OfferConfirmDialogData,
} from '../../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import {
  PermissionTreeComponent,
  PermissionGroupAction,
  SelectablePermission
} from '../components/permission-tree/permission-tree.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';

type PermissionRow = SelectablePermission;
type PermissionGroupSection = PermissionTreeGroup<PermissionRow>;

@Component({
  selector: 'app-role-permissions',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, RouterModule, TranslateModule, PermissionTreeComponent, AppPluralPipe, DashboardEmptyComponent],
  templateUrl: './role-permissions.component.html',
  styleUrl: './role-permissions.component.scss'
})
export class RolePermissionsComponent implements OnInit, OnDestroy, HasUnsavedChanges {
  private readonly subs = new Subscription();
  /** Reload the same role (retry, language change, failed save) — keeps in-progress edits. */
  private readonly reload$ = new Subject<void>();
  private perms = inject(PermissionService);
  /**
   * This page both views and edits a role: saving its permissions needs Roles.Update
   * (every /roles/{id}/permissions endpoint); without it the page is read-only (BUG-2739, BUG-4116).
   */
  readonly canManage = computed(() => this.perms.actions('roles').update && this.roleEditable());
  /**
   * BUG-4472: the server refuses changing this role's permissions (SuperAdmin, or a role you hold) —
   * the page is read-only with a note instead of «إلغاء تحديد الكل» / «حفظ» ending in a toast.
   * True until the role loads, and when an older API doesn't say.
   */
  private readonly roleEditable = signal(true);
  /** BUG-4472: translation key of the read-only note, or null. */
  lockMessageKey: string | null = null;
  deptId: string | null = null;
  roleId: string | null = null;

  deptName = '';
  managers: DepartmentManager[] = [];
  employeeCount = 0;
  roleName = '';
  roleDescription = '';
  hasDepartmentContext = false;

  isLoading = true;
  loadError = false;
  /** The role in the URL doesn't exist (404, or 400 for a malformed id) — BUG-3638. */
  notFound = false;
  isSaving = false;

  permissions: PermissionRow[] = [];
  private originalSelectedIds = new Set<string>();
  /**
   * The version of the assignment `originalSelectedIds` came from; sent with the save so a stale
   * page (another tab/admin saved in between) is refused instead of silently overwriting (BUG-3697).
   */
  private concurrencyStamp: string | null = null;
  /** TAS-3649 guide: the list's numeric `permissionsVersion`, sent back as expectedPermissionsVersion. */
  private permissionsVersion: number | null = null;
  groupedPermissions: PermissionGroupSection[] = [];

  /** TAS-3649: the role may hold Host and Ride permissions together (nothing is blocked). */
  allowsBothDomains = false;
  /** TAS-3649: the saved permissions already mix Host and Ride (SuperAdmin, data from before the rule). */
  private originalMixed = false;
  /** TAS-3649: a refused save (Host and Ride together, also through an employee's other roles), shown above the list. */
  domainError: string | null = null;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private departmentService: DepartmentService,
    private translate: TranslateService,
    private toastr: ToastrService,
    private pageTitleOverride: PageTitleOverrideService,
    private dialog: MatDialog
  ) {
    // TAS-3308: the role changed in another tab — reload it (new stamp, so the next save isn't
    // refused). With unticked/ticked changes not saved yet, or a save running, ask instead.
    inject(CrossTabSyncService).watch({
      entities: ['roles'],
      reload: () => this.reload$.next(),
      hasUnsavedChanges: () => this.hasUnsavedChanges() || this.isSaving,
      destroyRef: inject(DestroyRef),
    });
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get backRoute(): string {
    return this.deptId
      ? `/${this.currentLang}/d3/permissions/${this.deptId}`
      : `/${this.currentLang}/d3/roles`;
  }

  ngOnInit(): void {
    // The component is reused when only the route params change (address bar, back/forward),
    // so the ids must follow the URL instead of being read once from the snapshot.
    const params$ = this.route.paramMap.pipe(
      map(p => ({ deptId: p.get('id'), roleId: p.get('roleId') })),
      distinctUntilChanged((a, b) => a.deptId === b.deptId && a.roleId === b.roleId),
      tap(({ deptId, roleId }) => {
        this.deptId = deptId;
        this.roleId = roleId;
        this.resetState();
      }),
      map(() => false)
    );

    this.subs.add(
      merge(
        params$,
        this.reload$.pipe(map(() => true)),
        this.translate.onLangChange.pipe(map(() => true))
      )
        // A newer id cancels the previous requests, so a late answer for the old role never lands on the new one.
        .pipe(switchMap(keepEdits => this.loadData(keepEdits)))
        .subscribe()
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    this.pageTitleOverride.clear();
  }

  /** Clears everything shown for the previous role so none of it leaks onto the new one. */
  private resetState(): void {
    this.permissions = [];
    this.originalSelectedIds = new Set<string>();
    this.concurrencyStamp = null;
    this.permissionsVersion = null;
    this.allowsBothDomains = false;
    this.originalMixed = false;
    this.domainError = null;
    this.roleEditable.set(true);
    this.lockMessageKey = null;
    this.groupedPermissions = [];
    this.deptName = '';
    this.managers = [];
    this.employeeCount = 0;
    this.roleName = '';
    this.roleDescription = '';
    this.hasDepartmentContext = false;
    this.isLoading = true;
    this.loadError = false;
    this.notFound = false;
    this.pageTitleOverride.clear();
  }

  private loadData(keepEdits: boolean): Observable<unknown> {
    const roleId = this.roleId;
    const deptId = this.deptId;
    if (!roleId) {
      this.isLoading = false;
      this.notFound = true;
      return EMPTY;
    }
    this.isLoading = true;
    this.loadError = false;

    // Preserve in-progress edits across a reload of the same role (language change, retry, a refused save).
    // Kept as the admin's own changes (ticked / cleared) rather than the whole selection, so they are
    // re-applied on top of the server's current assignment — a permission someone else added or removed
    // in the meantime is kept as they left it instead of being undone by the next save (BUG-3697).
    const wasTouched = keepEdits && this.isDirty;
    const addedByAdmin = new Set(
      this.permissions.filter(p => p.selected && !this.originalSelectedIds.has(p.id)).map(p => p.id)
    );
    const removedByAdmin = new Set(
      this.permissions.filter(p => !p.selected && this.originalSelectedIds.has(p.id)).map(p => p.id)
    );

    // BUG-4286: Roles.Update now reads the permission catalog without Permissions.View. The groups
    // and the department header are side reads: refused (403), the page still opens — the tree
    // lists every permission under "ungrouped" and the header falls back to the role's own department.
    return forkJoin({
      perms: this.departmentService.getPermissions(),
      groups: this.departmentService.getAllPermissionGroupsForDropdown().pipe(fallbackOnForbidden<PermissionGroup[]>([])),
      rolePermsState: this.departmentService.getRolePermissionsWithVersion(roleId),
      role: this.departmentService.getRoleById(roleId),
      dept: deptId
        ? this.departmentService.getDepartmentById(deptId).pipe(fallbackOnForbidden<Department | null>(null))
        : of(null)
    }).pipe(
      tap(({ perms, groups, rolePermsState, role, dept }) => {
        const rolePerms = rolePermsState.permissions;
        // The URL pairs the role with a department it doesn't belong to (edited or stale link):
        // open it under its own department (or the roles list for a general role) instead of showing
        // another department's header over it — a save would edit that other role (BUG-3683).
        if (deptId && (role.departmentId ?? '').toLowerCase() !== deptId.toLowerCase()) {
          const target = role.departmentId
            ? ['/', this.currentLang, 'd3', 'permissions', role.departmentId, 'role', role.id || roleId]
            : ['/', this.currentLang, 'd3', 'roles', role.id || roleId];
          this.router.navigate(target, { replaceUrl: true });
          return;
        }

        this.originalSelectedIds = new Set(rolePerms.map(p => p.id));
        this.concurrencyStamp = rolePermsState.concurrencyStamp;
        this.permissionsVersion = rolePermsState.permissionsVersion;
        this.allowsBothDomains = readAllowsBothDomains(role) === true;
        // BUG-4472: a protected role opens read-only; edits kept from before a reload are dropped below.
        const editable = roleCanEdit(role);
        this.roleEditable.set(editable);
        this.lockMessageKey = editable ? null : roleLockMessageKey(roleLockReason(role));
        this.originalMixed = selectedSide(rolePerms) === 'mixed';
        const keepTouched = wasTouched && editable;
        this.permissions = perms.map(p => ({
          ...p,
          selected: keepTouched
            ? addedByAdmin.has(p.id) || (this.originalSelectedIds.has(p.id) && !removedByAdmin.has(p.id))
            : this.originalSelectedIds.has(p.id)
        }));
        // A permission the admin cleared may now be required by one someone else added — keep it on.
        if (keepTouched) this.selectImpliedOfSelected();
        this.buildGroups(groups);

        this.hasDepartmentContext = !!dept;
        if (dept) {
          this.deptName = resolveBilingualText(this.currentLang, dept.nameAr, dept.nameEn, dept.name);
          this.managers = dept.managers?.length
            ? dept.managers
            : (dept.managerFullName ? [{ id: '', fullName: dept.managerFullName, avatar: dept.managerAvatar }] : []);
          this.employeeCount = dept.employeeCount;
        } else {
          this.deptName = resolveBilingualText(
            this.currentLang, role.departmentNameAr, role.departmentNameEn, role.departmentName
          );
        }
        this.roleName = resolveBilingualText(this.currentLang, role.nameAr, role.nameEn, role.name);
        // The role's own description; empty → nothing is shown (no placeholder text).
        this.roleDescription = (
          resolveBilingualText(this.currentLang, role.descriptionAr, role.descriptionEn, role.description) || ''
        ).trim();
        this.pageTitleOverride.set(this.roleName);
        this.isLoading = false;
      }),
      catchError(err => {
        // The role doesn't exist (404), or a first load with a malformed id (400): a "not found"
        // state with a way back, instead of a retry card and save buttons (BUG-3638).
        const status = (err as { status?: number })?.status;
        if (status === 404 || (status === 400 && !keepEdits)) {
          this.resetState();
          this.isLoading = false;
          this.notFound = true;
          return EMPTY;
        }
        // A new role id: drop the previous role's data so the error isn't shown on top of it.
        // Reloading the same role (retry, language change, failed save): keep the admin's unsaved edits.
        if (!keepEdits) this.resetState();
        this.isLoading = false;
        this.loadError = true;
        this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.addRolePage.loadError')));
        return EMPTY;
      })
    );
  }

  retryLoad(): void {
    this.reload$.next();
  }

  // ── Grouping ────────────────────────────────────────────────
  /** Top-level groups, each holding its sub-groups. */
  private buildGroups(groups: PermissionGroup[]): void {
    this.groupedPermissions = buildPermissionTree(
      this.permissions,
      groups,
      this.currentLang,
      this.translate.instant('d3.addRolePage.ungrouped')
    );
  }

  // ── Selection ──────────────────────────────────────────────
  get selectedCount(): number {
    return this.permissions.filter(p => p.selected).length;
  }

  get allPermissionsSelected(): boolean {
    return this.permissions.length > 0 && this.permissions.every(p => p.selected);
  }

  toggleSelectAll(): void {
    if (!this.canManage()) return;
    this.domainError = null;
    const selectAll = !this.allPermissionsSelected;
    if (!selectAll) {
      this.permissions.forEach(p => p.selected = false);
      return;
    }
    // TAS-3649: "select all" never mixes Host and Ride on a role that isn't exempt.
    this.warnSkipped(this.selectAllowed(this.permissions));
  }

  // ── Host / Ride (TAS-3649) ─────────────────────────────────

  /** Arrow function so the tree component can call it with this page as `this`. */
  readonly domainBlockedBy = (perm: PermissionRow): 'Host' | 'Ride' | null =>
    this.canManage()
      ? domainBlockingSide(perm, this.permissions.filter(p => p.selected), this.allowsBothDomains)
      : null;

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

  /**
   * Group actions (the group checkbox and its quick links) cover the group and its sub-groups:
   * all = pick everything, none = clear, base = keep only the base (view) permissions.
   */
  applyGroupAction({ group, action }: PermissionGroupAction): void {
    if (!this.canManage()) return;
    this.domainError = null;
    const perms = group.allPerms;
    const keep = action === 'all' ? perms : action === 'base' ? perms.filter(p => p.isBase === true) : [];
    // TAS-3649: never mixes Host and Ride; what can't be added stays off and is named once.
    const skipped = this.selectAllowed(keep);
    this.warnSkipped(skipped);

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
          names: [...pending].map(p => this.permName(p)).join(this.currentLang === 'en' ? ', ' : '، ')
        })
      );
    }
  }

  /** Ticks everything a ticked permission implies, so a merged selection never breaks a dependency. */
  private selectImpliedOfSelected(): void {
    const byId = new Map(this.permissions.map(p => [p.id, p]));
    for (const p of this.permissions.filter(x => x.selected)) {
      this.impliedIdsOf(p.id).forEach(id => {
        const implied = byId.get(id);
        if (implied) implied.selected = true;
      });
    }
  }

  private impliedIdsOf(permId: string): Set<string> {
    return resolveTransitiveImpliedIds(permId, id => this.permissions.find(p => p.id === id)?.impliedPermissionIds);
  }

  private blockingDependents(perm: PermissionRow): PermissionRow[] {
    return this.permissions.filter(
      p => p.selected && p.id !== perm.id && this.impliedIdsOf(p.id).has(perm.id)
    );
  }

  /** Arrow function so the tree component can call it with this page as `this`. */
  readonly isLocked = (perm: PermissionRow): boolean =>
    perm.selected && this.blockingDependents(perm).length > 0;

  permName(perm: RolePermission): string {
    return resolveBilingualText(this.currentLang, perm.nameAr, perm.nameEn, perm.name);
  }

  togglePermission(perm: PermissionRow, checked: boolean): void {
    if (!this.canManage()) return;
    // TAS-3649: the refusal was about the old pick; it goes away once the admin changes it.
    this.domainError = null;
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
          names: dependents.map(d => this.permName(d)).join(this.currentLang === 'en' ? ', ' : '، ')
        })
      );
      return;
    }
    perm.selected = false;
  }

  // ── Save (only when the selection differs from the original assignment) ─────────────
  get isDirty(): boolean {
    if (this.permissions.length === 0) return false;
    // Compare only what the page shows; assigned permissions missing from the catalog aren't edits.
    const shownIds = new Set(this.permissions.map(p => p.id));
    const originalShown = [...this.originalSelectedIds].filter(id => shownIds.has(id));
    const current = this.permissions.filter(p => p.selected);
    if (current.length !== originalShown.length) return true;
    return current.some(p => !this.originalSelectedIds.has(p.id));
  }

  /** Assigned permissions the page couldn't show; a save keeps them so it never strips access it can't see. */
  private get hiddenAssignedIds(): string[] {
    const shownIds = new Set(this.permissions.map(p => p.id));
    return [...this.originalSelectedIds].filter(id => !shownIds.has(id));
  }

  save(): void {
    if (!this.canManage()) return;
    if (!this.roleId || !this.isDirty || this.isSaving || this.isLoading || this.loadError) return;
    // Pin the role the admin is looking at now; the URL may change while the dialog is open.
    const roleId = this.roleId;

    // TAS-3649: Host and Ride together on a role that isn't exempt — the API would refuse it.
    // (A role already saved mixed, e.g. SuperAdmin, isn't held back here; the API decides.)
    if (!this.allowsBothDomains && !this.originalMixed && selectedSide(this.permissions.filter(p => p.selected)) === 'mixed') {
      this.domainError = this.translate.instant('d3.permissionDomain.mixedRefused');
      return;
    }

    // Clearing every permission can be intentional (suspend the role without deleting it),
    // but it strips access from everyone assigned to it — so ask first.
    if (this.selectedCount === 0) {
      this.dialog.open<OfferConfirmDialogComponent, OfferConfirmDialogData, boolean>(OfferConfirmDialogComponent, {
        width: '440px',
        maxWidth: '95vw',
        data: {
          title: 'd3.permissions.rolePermsEdit.removeAllTitle',
          message: 'd3.permissions.rolePermsEdit.removeAllMessage',
          confirmLabel: 'd3.permissions.rolePermsEdit.removeAllConfirm',
          icon: 'shield-off',
          tone: 'danger',
        },
      }).afterClosed().subscribe(ok => { if (ok) this.persist(roleId); });
      return;
    }

    this.persist(roleId);
  }

  private persist(roleId: string): void {
    // The URL moved to another role (or it failed to load) since save was pressed — don't write anything.
    if (!this.canManage() || this.isSaving || this.isLoading || this.loadError || roleId !== this.roleId) return;

    const backRoute = this.backRoute;
    const currentIds = new Set([
      ...this.permissions.filter(p => p.selected).map(p => p.id),
      ...this.hiddenAssignedIds
    ]);

    // One atomic request with the full final list: the server applies the whole change or none of it,
    // so a failed save never leaves the role half-updated.
    // The version the page was loaded with: the server refuses the save if the role changed since (BUG-3697).
    this.isSaving = true;
    this.domainError = null;
    this.departmentService.replaceRolePermissions(roleId, [...currentIds], this.concurrencyStamp, this.permissionsVersion).subscribe({
      next: (res) => {
        this.isSaving = false;
        this.toastr.success(this.translate.instant('d3.permissions.rolePermsEdit.saveSuccess'));
        // Only touch the page if it still shows the role that was saved
        if (roleId !== this.roleId) return;
        this.originalSelectedIds = new Set(currentIds);
        // Older servers answer without a stamp; keep the current one rather than dropping the check.
        this.concurrencyStamp = readConcurrencyStamp(res) ?? this.concurrencyStamp;
        this.permissionsVersion = readPermissionsVersion(res) ?? this.permissionsVersion;
        this.router.navigate([backRoute]);
      },
      error: (err) => {
        this.isSaving = false;
        // Both ROLE_PERMISSIONS_CONFLICT and TAS-3649's PERMISSION_DOMAIN_CONCURRENCY_CONFLICT (409):
        // show the message and reload with the admin's edits kept — never resent automatically.
        if (isConcurrencyConflict(err)) {
          // Someone else saved this role's permissions after the page loaded: nothing was written.
          // The reload below brings their changes in (and a fresh stamp) and re-applies the admin's on top,
          // to review and save again. The server's message comes localized by Accept-Language.
          this.toastr.warning(conflictMessage(err, this.translate.instant('d3.permissions.rolePermsEdit.conflict')));
          if (roleId === this.roleId) this.reload$.next();
          return;
        }
        // TAS-3649: Host and Ride together (on the role, or through an employee's other roles) —
        // shown above the list, the admin's picks stay as they are.
        if (roleId === this.roleId) this.domainError = apiFieldMessage(err, ...ROLE_PERMISSIONS_FIELDS);
        // BUG-3836: a 403 without a message reads "no permission", not "error saving".
        this.toastr.error(actionErrorMessage(err, this.translate, 'd3.toast.saveError'));
        // Nothing was written (the save is atomic). Reload the server's assignment but keep the admin's
        // edits, so the next save sends the same change against the up-to-date original.
        if (roleId === this.roleId) this.reload$.next();
      }
    });
  }

  cancel(): void {
    this.router.navigate([this.backRoute]); // the leave guard asks first when something changed
  }

  // ── Unsaved changes (BUG-3687) ────────────────────────────

  /** Permissions ticked or cleared and not saved yet (a successful save resets the original first). */
  hasUnsavedChanges(): boolean {
    return this.canManage() && this.isDirty;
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
