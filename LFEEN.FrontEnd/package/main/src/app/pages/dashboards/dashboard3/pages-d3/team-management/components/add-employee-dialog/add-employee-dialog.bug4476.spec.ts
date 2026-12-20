import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of, throwError } from 'rxjs';
import { DepartmentService } from '../../../../services/department.service';
import { Employee } from '../../../../interfaces/department.model';
import { AddEmployeeDialogComponent, isOwnRolesError } from './add-employee-dialog.component';
import { isSameUser } from '../all-employees/all-employees.component';

/**
 * BUG-4476: editing your own account left "Job role" open; saving a change was refused by the API
 * (400 CannotModifyOwnRoles) with only a toast. Your roles are now locked with a hint under them,
 * while name / email / phone stay editable and the save sends your current roles unchanged.
 */
describe('AddEmployeeDialog own roles (BUG-4476)', () => {
  const me: Partial<Employee> = {
    userId: 'U-ME', fullName: 'Noran', email: 'me@x.co', phoneNumber: '',
    roles: [{ roleId: 'r1', name: 'Manager' }, { roleId: 'r2', name: 'Agent' }] as Employee['roles'],
  };
  const ownRolesRefusal = new HttpErrorResponse({
    status: 400,
    error: { errorCode: 'CannotModifyOwnRoles', errors: [{ field: 'UserId', message: 'You cannot modify your own roles.' }] },
  });

  let fixture: ComponentFixture<AddEmployeeDialogComponent>;
  let comp: AddEmployeeDialogComponent;
  let dept: jasmine.SpyObj<DepartmentService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let close: jasmine.Spy;

  function create(data: Record<string, unknown>): void {
    dept = jasmine.createSpyObj('DepartmentService', ['getDepartmentRoles', 'getAllDepartmentsForDropdown', 'getEmployeeById', 'updateEmployee', 'addEmployee']);
    dept.getDepartmentRoles.and.returnValue(of([{ id: 'r1', name: 'Manager' }, { id: 'r2', name: 'Agent' }, { id: 'r3', name: 'Viewer' }] as any));
    dept.getAllDepartmentsForDropdown.and.returnValue(of([]));
    dept.getEmployeeById.and.returnValue(NEVER as any);
    dept.updateEmployee.and.returnValue(of({} as any));
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [AddEmployeeDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { disableClose: false, close, backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: toastr },
        { provide: DepartmentService, useValue: dept },
      ],
    });
    fixture = TestBed.createComponent(AddEmployeeDialogComponent);
    comp = fixture.componentInstance;
    fixture.detectChanges();
    // The details GET never answers in these tests: let the save go through with the row's values.
    comp.isLoadingDetails = false;
  }

  const roles = () => comp.employeeForm.get('roleIds')!;
  const hint = () => (fixture.nativeElement.querySelector('#add-emp-role-hint') as HTMLElement | null)?.textContent?.trim();
  const sentBody = () => dept.updateEmployee.calls.mostRecent().args[2] as { fullName: string; roleIds: string[] };

  afterEach(() => fixture?.destroy());

  it('isSameUser compares ids trimmed and case-insensitively, never matching an empty id', () => {
    expect(isSameUser(' u-me ', 'U-ME')).toBeTrue();
    expect(isSameUser('U-OTHER', 'U-ME')).toBeFalse();
    expect(isSameUser('', '')).toBeFalse();
    expect(isSameUser('U-ME', null)).toBeFalse();
  });

  it('isOwnRolesError reads the code at the top level or in errors[]', () => {
    expect(isOwnRolesError(ownRolesRefusal)).toBeTrue();
    expect(isOwnRolesError({ error: { errors: [{ code: 'CANNOTMODIFYOWNROLES' }] } })).toBeTrue();
    expect(isOwnRolesError({ error: { errorCode: 'ValidationFailed' } })).toBeFalse();
    expect(isOwnRolesError(null)).toBeFalse();
  });

  it('own account: roles are locked, shown, and the hint says why', () => {
    create({ departmentId: 'd1', employee: me, isSelf: true });
    expect(comp.ownRolesLocked).toBeTrue();
    expect(roles().disabled).toBeTrue();
    expect(roles().value).toEqual(['r1', 'r2']);
    expect(hint()).toBe('d3.teamManagement.addEmployeeDialog.ownRolesLocked');
    expect(comp.employeeForm.get('fullName')!.enabled).toBeTrue();
    expect(comp.employeeForm.get('email')!.enabled).toBeTrue();
    expect(comp.employeeForm.get('phoneNumber')!.enabled).toBeTrue();
  });

  it('own account: saving a name change sends the current roles unchanged (not an empty list)', () => {
    create({ departmentId: 'd1', employee: me, isSelf: true });
    comp.employeeForm.get('fullName')!.setValue('Noran M');
    comp.saveEmployee();
    expect(dept.updateEmployee).toHaveBeenCalledTimes(1);
    expect(sentBody().fullName).toBe('Noran M');
    expect(sentBody().roleIds).toEqual(['r1', 'r2']);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('another employee: roles stay editable as before and the chosen roles are sent', () => {
    create({ departmentId: 'd1', employee: { ...me, userId: 'U-OTHER' }, isSelf: false });
    expect(comp.ownRolesLocked).toBeFalse();
    expect(roles().enabled).toBeTrue();
    expect(hint()).toBe('d3.teamManagement.addEmployeeDialog.jobRoleMultiHint');
    roles().setValue(['r3']);
    comp.saveEmployee();
    expect(sentBody().roleIds).toEqual(['r3']);
  });

  it('add mode ignores isSelf: roles stay editable', () => {
    create({ departmentId: 'd1', isSelf: true });
    expect(comp.ownRolesLocked).toBeFalse();
    expect(roles().enabled).toBeTrue();
  });

  it('fallback: a CannotModifyOwnRoles refusal locks the field back to the saved roles with an inline error', () => {
    create({ departmentId: 'd1', employee: me });
    dept.updateEmployee.and.returnValue(throwError(() => ownRolesRefusal));
    roles().setValue(['r3']);
    comp.saveEmployee();
    fixture.detectChanges();
    expect(close).not.toHaveBeenCalled();
    expect(toastr.error).not.toHaveBeenCalled();
    expect(roles().disabled).toBeTrue();
    expect(roles().value).toEqual(['r1', 'r2']);
    expect(comp.serverErrors['roleIds']).toBe('d3.teamManagement.addEmployeeDialog.ownRolesLocked');

    // The next save goes through with the saved roles.
    dept.updateEmployee.and.returnValue(of({} as any));
    comp.saveEmployee();
    expect(sentBody().roleIds).toEqual(['r1', 'r2']);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('other server errors keep the previous handling (toast for unmapped fields)', () => {
    create({ departmentId: 'd1', employee: { ...me, userId: 'U-OTHER' } });
    dept.updateEmployee.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 400, error: { errors: [{ field: 'Something', message: 'Boom' }] },
    })));
    comp.saveEmployee();
    expect(toastr.error).toHaveBeenCalledWith('Boom');
    expect(roles().enabled).toBeTrue();
  });
});
