import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { DepartmentService } from '../../services/department.service';
import { PermissionService } from '../../services/permission.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { roleCanDelete, roleCanEdit, roleLockMessageKey, roleLockReason } from '../../utils/role-lock.util';
import { RolesComponent } from '../roles/roles.component';
import { PermissionsComponent } from './permissions.component';
import { RolePermissionsComponent } from './role-permissions/role-permissions.component';

/**
 * BUG-4472: the SuperAdmin role (and any role the signed-in user holds) offered «تعديل», «حذف»,
 * «إلغاء تحديد الكل» and «حفظ التغييرات» behind scary confirmations, then the API refused with a toast.
 * The API now sends isSystem / canEdit / canDelete; those roles are read-only with a note saying why.
 * Roles without the fields (older API) behave exactly as before.
 */
const DEPT_ID = 'dept-4472';

const base = {
  description: '', descriptionAr: '', descriptionEn: '',
  departmentName: '', departmentNameAr: '', departmentNameEn: '',
  isManagerRole: false, createdAt: '2026-12-24', updatedAt: null,
};
const superAdmin = {
  ...base, id: 'r-super', name: 'SuperAdmin', nameAr: 'مدير النظام', nameEn: 'SuperAdmin',
  departmentId: null, isManagerRole: true, isSystem: true, canEdit: false, canDelete: false,
};
const ownRole = {
  ...base, id: 'r-own', name: 'Support Lead', nameAr: 'قائد الدعم', nameEn: 'Support Lead',
  departmentId: DEPT_ID, isSystem: false, canEdit: false, canDelete: false,
};
const normalRole = {
  ...base, id: 'r-normal', name: 'Agent', nameAr: 'موظف', nameEn: 'Agent',
  departmentId: DEPT_ID, isSystem: false, canEdit: true, canDelete: true,
};
/** An older API: none of the new fields. */
const legacyRole = {
  ...base, id: 'r-legacy', name: 'Legacy', nameAr: 'قديم', nameEn: 'Legacy', departmentId: DEPT_ID,
};
const ROLES: any[] = [superAdmin, ownRole, normalRole, legacyRole];

const perm = {
  id: 'p1', permissionGroupId: 'g1', permissionGroupName: 'Roles', code: 'Roles.View', name: 'View roles',
  description: '', action: 'View', createdAt: '', updatedAt: null, impliedPermissionIds: [],
};

function setup<T>(cmp: Type<T>, params: Record<string, string>, opts: { role?: any } = {}) {
  const departmentService = {
    getAllRolesForDropdown: () => of(ROLES),
    getAllDepartmentsForDropdown: () => of([]),
    getDepartmentById: () => of({ id: DEPT_ID, name: 'Support', nameAr: 'الدعم', nameEn: 'Support', employeeCount: 3, managers: [] }),
    getDepartmentRoles: () => of([ownRole, normalRole, legacyRole]),
    getPermissions: () => of([perm]),
    getAllPermissionGroupsForDropdown: () => of([]),
    getRolePermissionsWithVersion: () => of({ permissions: [perm], concurrencyStamp: 'x', permissionsVersion: 1 }),
    getRoleById: () => of(opts.role ?? normalRole),
    getEmployeeCountForRole: jasmine.createSpy('getEmployeeCountForRole').and.returnValue(of(0)),
    updateRolePermissions: jasmine.createSpy('updateRolePermissions'),
    deleteRole: jasmine.createSpy('deleteRole'),
  };
  TestBed.configureTestingModule({
    imports: [cmp, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: DepartmentService, useValue: departmentService },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(params)), snapshot: { paramMap: convertToParamMap(params) } } },
      { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {} } },
      { provide: PermissionService, useValue: { has: () => true, hasAll: () => true, actions: () => ({ view: true, create: true, update: true, delete: true }) } },
      { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
    ],
  });
  const fixture = TestBed.createComponent(cmp);
  fixture.detectChanges();
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement, departmentService };
}

describe('BUG-4472 protected roles are read-only', () => {
  describe('role-lock util', () => {
    it('SuperAdmin: no edit, no delete, reason "system"', () => {
      expect(roleCanEdit(superAdmin)).toBeFalse();
      expect(roleCanDelete(superAdmin)).toBeFalse();
      expect(roleLockReason(superAdmin)).toBe('system');
      expect(roleLockMessageKey('system')).toBe('d3.rolesPage.lock.system');
    });

    it('a role you hold: no edit, no delete, reason "own"', () => {
      expect(roleCanEdit(ownRole)).toBeFalse();
      expect(roleCanDelete(ownRole)).toBeFalse();
      expect(roleLockReason(ownRole)).toBe('own');
      expect(roleLockMessageKey('own')).toBe('d3.rolesPage.lock.own');
    });

    it('a normal role and an older API (no fields) stay editable', () => {
      for (const r of [normalRole, legacyRole, null, undefined]) {
        expect(roleCanEdit(r as any)).toBeTrue();
        expect(roleCanDelete(r as any)).toBeTrue();
        expect(roleLockReason(r as any)).toBeNull();
      }
    });
  });

  describe('RolesComponent (d3/roles)', () => {
    const rowOf = (el: HTMLElement, name: string) =>
      Array.from(el.querySelectorAll<HTMLTableRowElement>('tr.rp-row')).find(tr => tr.textContent!.includes(name))!;

    it('SuperAdmin and your own role: no ⋮ menu, a lock with the reason instead', () => {
      const { fixture, el } = setup(RolesComponent, {});
      for (const [name, key] of [['مدير النظام', 'd3.rolesPage.lock.system'], ['قائد الدعم', 'd3.rolesPage.lock.own']]) {
        const row = rowOf(el, name);
        expect(row).withContext(name).toBeTruthy();
        expect(row.querySelector('.rp-dots')).withContext(name).toBeNull();
        expect(row.querySelector('.rp-lock')?.getAttribute('aria-label')).withContext(name).toBe(key);
      }
      fixture.destroy();
    });

    it('normal and older-API roles keep the ⋮ menu and no lock (unchanged)', () => {
      const { fixture, el } = setup(RolesComponent, {});
      for (const name of ['موظف', 'قديم']) {
        const row = rowOf(el, name);
        expect(row.querySelector('.rp-dots')).withContext(name).not.toBeNull();
        expect(row.querySelector('.rp-lock')).withContext(name).toBeNull();
      }
      fixture.destroy();
    });

    it('edit/delete called directly on SuperAdmin do nothing (no dialog, no request)', () => {
      const { fixture, departmentService } = setup(RolesComponent, {});
      const cmp = fixture.componentInstance as RolesComponent;
      const row = cmp.allRoles.find(r => r.id === superAdmin.id)!;
      const dialogOpen = spyOn((cmp as any).dialog, 'open');
      cmp.editRole(row);
      cmp.deleteRole(row);
      expect(dialogOpen).not.toHaveBeenCalled();
      expect(departmentService.getEmployeeCountForRole).not.toHaveBeenCalled();
      expect(departmentService.deleteRole).not.toHaveBeenCalled();
      fixture.destroy();
    });
  });

  describe('PermissionsComponent (d3/permissions/:id)', () => {
    const menuBtn = 'button[aria-label="d3.permissions.table.roleActionsAria"]';

    it('your own role: no ⋮ menu, lock instead; other roles keep the menu', () => {
      const { fixture, el } = setup(PermissionsComponent, { id: DEPT_ID });
      const rows = Array.from(el.querySelectorAll<HTMLTableRowElement>('tbody tr'));
      const own = rows.find(tr => tr.textContent!.includes('قائد الدعم'))!;
      const normal = rows.find(tr => tr.textContent!.includes('موظف'))!;
      const legacy = rows.find(tr => tr.textContent!.includes('قديم'))!;
      expect(own.querySelector(menuBtn)).toBeNull();
      expect(own.querySelector('span[role="img"]')?.getAttribute('aria-label')).toBe('d3.rolesPage.lock.own');
      expect(normal.querySelector(menuBtn)).not.toBeNull();
      expect(legacy.querySelector(menuBtn)).not.toBeNull();
      expect(normal.querySelector('span[role="img"]')).toBeNull();
      fixture.destroy();
    });
  });

  describe('RolePermissionsComponent (d3/roles/:roleId)', () => {
    it('SuperAdmin: read-only — no «إلغاء تحديد الكل», no «حفظ», a note saying why', () => {
      const { fixture, el } = setup(RolePermissionsComponent, { roleId: superAdmin.id }, { role: superAdmin });
      const cmp = fixture.componentInstance as RolePermissionsComponent;
      expect(cmp.canManage()).toBeFalse();
      expect(el.querySelector('.select-all-btn')).toBeNull();
      expect(el.querySelector('.save-btn')).toBeNull();
      expect(el.querySelector('.domain-note--locked')?.textContent).toContain('d3.rolesPage.lock.system');
      // Even called directly, nothing is cleared and nothing can be saved.
      cmp.toggleSelectAll();
      expect(cmp.selectedCount).toBe(1);
      expect(cmp.hasUnsavedChanges()).toBeFalse();
      fixture.destroy();
    });

    it('your own role: the same, with the "own role" note', () => {
      const { fixture, el } = setup(RolePermissionsComponent, { roleId: ownRole.id }, { role: { ...ownRole, departmentId: null } });
      expect(el.querySelector('.save-btn')).toBeNull();
      expect(el.querySelector('.domain-note--locked')?.textContent).toContain('d3.rolesPage.lock.own');
      fixture.destroy();
    });

    it('a normal role and an older-API role keep «تحديد الكل» and «حفظ», no note (unchanged)', () => {
      for (const role of [normalRole, legacyRole]) {
        TestBed.resetTestingModule();
        const { fixture, el } = setup(RolePermissionsComponent, { roleId: role.id }, { role: { ...role, departmentId: null } });
        expect((fixture.componentInstance as RolePermissionsComponent).canManage()).withContext(role.id).toBeTrue();
        expect(el.querySelector('.select-all-btn')).withContext(role.id).not.toBeNull();
        expect(el.querySelector('.save-btn')).withContext(role.id).not.toBeNull();
        expect(el.querySelector('.domain-note--locked')).withContext(role.id).toBeNull();
        fixture.destroy();
      }
    });
  });
});
