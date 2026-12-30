import { TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { DepartmentService } from '../../../services/department.service';
import { LoginService } from '../../../services/login/login.service';
import { PageBreadcrumbTrailService } from '../../../services/page-breadcrumb-trail.service';
import { roleNameValidators, trimRoleText } from '../../../utils/role-name.validators';
import { AddRoleDialogComponent } from '../components/add-role-dialog/add-role-dialog.component';
import { AddRoleComponent } from './add-role.component';

/**
 * BUG-5270: «إضافة دور وظيفي» accepted a name of spaces only — no «اسم الدور مطلوب», and
 * POST roles was sent with nameAr/nameEn "   ". The name is now checked without the spaces
 * around it, focus goes to the field, and what is sent is trimmed. The edit dialog shares the checks.
 */
const perm = {
  id: 'p-dashboard', permissionGroupId: 'g1', permissionGroupName: 'Dashboard', code: 'Dashboard.View',
  name: 'View dashboard', nameAr: 'عرض لوحة التحكم', nameEn: 'View dashboard',
  description: '', action: 'View', createdAt: '', updatedAt: null, impliedPermissionIds: [],
};

function departmentServiceMock() {
  return {
    getPermissions: () => of([perm]),
    getAllPermissionGroupsForDropdown: () => of([]),
    getAllDepartmentsForDropdown: () => of([]),
    getDepartmentById: () => of({ id: 'd1', name: 'Support', nameAr: 'الدعم', nameEn: 'Support', employeeCount: 0 }),
    getRoleById: () => of({}),
    createRole: jasmine.createSpy('createRole').and.returnValue(of({ id: 'new-role' })),
    updateRole: jasmine.createSpy('updateRole').and.returnValue(of({ id: 'r1' })),
  };
}

const toastr = () => ({ success: jasmine.createSpy(), error: jasmine.createSpy(), warning: jasmine.createSpy() });

describe('BUG-5270 role name made of spaces', () => {
  describe('roleNameValidators / trimRoleText', () => {
    const errorsOf = (value: string) => new FormControl(value, roleNameValidators()).errors;

    it('empty and spaces only are "required"', () => {
      expect(errorsOf('')).toEqual(jasmine.objectContaining({ required: true }));
      expect(errorsOf('   ')).toEqual({ required: true });
    });

    it('one letter between spaces is too short; the length is counted without the spaces', () => {
      expect(errorsOf(' أ ')?.['minlength']).toEqual({ requiredLength: 2, actualLength: 1 });
      expect(errorsOf('أ')?.['minlength']).toBeTruthy();
    });

    it('a real name is valid, with or without spaces around it (unchanged)', () => {
      expect(errorsOf('مشرف')).toBeNull();
      expect(errorsOf('  مشرف الجودة  ')).toBeNull();
      expect(errorsOf('ab')).toBeNull();
    });

    it('trimRoleText trims text and turns anything else into ""', () => {
      expect(trimRoleText('  مشرف  ')).toBe('مشرف');
      expect(trimRoleText('   ')).toBe('');
      expect(trimRoleText(null)).toBe('');
      expect(trimRoleText(undefined)).toBe('');
    });
  });

  describe('AddRoleComponent (d3/roles/add)', () => {
    function setup() {
      const departmentService = departmentServiceMock();
      const toast = toastr();
      TestBed.configureTestingModule({
        imports: [AddRoleComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          provideNoopAnimations(),
          { provide: DepartmentService, useValue: departmentService },
          { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({})), snapshot: { paramMap: convertToParamMap({}) } } },
          { provide: ToastrService, useValue: toast },
          { provide: LoginService, useValue: { permissions: () => [] } },
          { provide: PageBreadcrumbTrailService, useValue: { set: () => {}, clear: () => {} } },
        ],
      });
      const fixture = TestBed.createComponent(AddRoleComponent);
      document.body.appendChild(fixture.nativeElement);
      fixture.detectChanges();
      fixture.detectChanges();
      const cmp = fixture.componentInstance;
      cmp.permissions[0].selected = true; // «عرض لوحة التحكم»
      const el = fixture.nativeElement as HTMLElement;
      return { fixture, cmp, el, departmentService, toast };
    }

    afterEach(() => document.querySelectorAll('app-add-role').forEach(n => n.remove()));

    it('3 spaces: «اسم الدور مطلوب», focus on the field, and no request', async () => {
      const { fixture, cmp, el, departmentService, toast } = setup();
      cmp.roleForm.get('nameAr')!.setValue('   ');
      el.querySelector<HTMLButtonElement>('.ar-save')!.focus();

      cmp.save();
      fixture.detectChanges();
      await Promise.resolve();

      expect(departmentService.createRole).not.toHaveBeenCalled();
      expect(toast.warning).toHaveBeenCalledWith('d3.toast.fillRequired');
      const input = el.querySelector<HTMLInputElement>('#role-nameAr')!;
      expect(el.querySelector('#role-nameAr-err')?.textContent).toContain('d3.addRolePage.validation.nameRequired');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(input);
      fixture.destroy();
    });

    it('a name with spaces around it is sent trimmed; a blank English name is not copied as spaces', () => {
      const { fixture, cmp, departmentService } = setup();
      cmp.roleForm.patchValue({ nameAr: '  مشرف الجودة  ', nameEn: '   ', descriptionAr: '  يراجع الطلبات  ' });

      cmp.save();

      expect(departmentService.createRole).toHaveBeenCalledTimes(1);
      const payload = departmentService.createRole.calls.mostRecent().args[0];
      expect(payload.nameAr).toBe('مشرف الجودة');
      expect(payload.nameEn).toBe('مشرف الجودة');
      expect(payload.descriptionAr).toBe('يراجع الطلبات');
      expect(payload.descriptionEn).toBe('يراجع الطلبات');
      expect(payload.permissionIds).toEqual(['p-dashboard']);
      fixture.destroy();
    });

    it('a normal name is sent exactly as before (unchanged)', () => {
      const { fixture, cmp, departmentService } = setup();
      cmp.roleForm.patchValue({ nameAr: 'مشرف', nameEn: 'Supervisor' });

      cmp.save();

      const payload = departmentService.createRole.calls.mostRecent().args[0];
      expect(payload).toEqual(jasmine.objectContaining({
        nameAr: 'مشرف', nameEn: 'Supervisor', descriptionAr: '', descriptionEn: '', isManagerRole: false,
      }));
      fixture.destroy();
    });
  });

  describe('AddRoleDialogComponent (edit / add from a department)', () => {
    function setup(role?: any) {
      const departmentService = departmentServiceMock();
      TestBed.configureTestingModule({
        imports: [AddRoleDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideNoopAnimations(),
          { provide: DepartmentService, useValue: departmentService },
          { provide: ToastrService, useValue: toastr() },
          { provide: LoginService, useValue: { permissions: () => [] } },
          { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close') } },
          { provide: MAT_DIALOG_DATA, useValue: { departmentId: 'd1', role } },
        ],
      });
      const fixture = TestBed.createComponent(AddRoleDialogComponent);
      fixture.detectChanges();
      return { fixture, cmp: fixture.componentInstance, departmentService };
    }

    it('3 spaces: refused as required, nothing sent', () => {
      const { fixture, cmp, departmentService } = setup();
      cmp.roleForm.get('nameAr')!.setValue('   ');

      cmp.save();

      expect(cmp.roleForm.get('nameAr')!.hasError('required')).toBeTrue();
      expect(cmp.nameError('nameAr')).toBe('d3.addRoleDialog.validation.nameRequired');
      expect(departmentService.createRole).not.toHaveBeenCalled();
      fixture.destroy();
    });

    it('editing: the name is sent and handed back to the table trimmed', () => {
      const role = { id: 'r1', name: 'مشرف', nameAr: 'مشرف', nameEn: '', description: '', isManagerRole: false };
      const { fixture, cmp, departmentService } = setup(role);
      cmp.roleForm.get('nameAr')!.setValue('  مشرف أول  ');

      cmp.save();

      const payload = departmentService.updateRole.calls.mostRecent().args[1];
      expect(payload.nameAr).toBe('مشرف أول');
      expect(payload.nameEn).toBe('مشرف أول');
      expect(cmp.dialogRef.close).toHaveBeenCalledWith(jasmine.objectContaining({ id: 'r1', nameAr: 'مشرف أول' }));
      fixture.destroy();
    });
  });
});
