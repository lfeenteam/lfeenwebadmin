import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';
import { DepartmentService } from '../../../../services/department.service';
import { Employee } from '../../../../interfaces/department.model';
import { AddEmployeeDialogComponent } from './add-employee-dialog.component';

/**
 * BUG-4409: 5 of 13 employees had older, non-Saudi numbers ("10 13561938", "+201013561938"…).
 * Opening "Edit" and saving (even only a role change) sent nothing and showed "fill all required".
 * The API now accepts any 7-15 digit number; the dialog checks the phone only when the admin
 * changes it, keeps an untouched number as stored, and shows a phone error under the field only.
 */
describe('AddEmployeeDialog legacy / international phone (BUG-4409)', () => {
  let fixture: ComponentFixture<AddEmployeeDialogComponent>;
  let comp: AddEmployeeDialogComponent;
  let dept: jasmine.SpyObj<DepartmentService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let input: HTMLInputElement;

  const employee = (phoneNumber: string | null): Partial<Employee> => ({
    userId: 'U1', fullName: 'نور محمد احمد', email: 'n@x.co', phoneNumber: phoneNumber as string,
    roles: [{ roleId: 'r1', name: 'Support' }] as Employee['roles'],
  });

  function create(data: Record<string, unknown>): void {
    dept = jasmine.createSpyObj('DepartmentService', ['getDepartmentRoles', 'getAllDepartmentsForDropdown', 'getEmployeeById', 'updateEmployee', 'addEmployee']);
    dept.getDepartmentRoles.and.returnValue(of([{ id: 'r1', name: 'Support' }, { id: 'r2', name: 'IT' }] as any));
    dept.getAllDepartmentsForDropdown.and.returnValue(of([]));
    // The fresh details answer with the same employee (as the server does).
    dept.getEmployeeById.and.returnValue(data['employee'] ? of(data['employee'] as Employee) : NEVER as any);
    dept.updateEmployee.and.returnValue(of({} as any));
    dept.addEmployee.and.returnValue(of({} as any));
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    TestBed.configureTestingModule({
      imports: [AddEmployeeDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { disableClose: false, close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: toastr },
        { provide: DepartmentService, useValue: dept },
      ],
    });
    fixture = TestBed.createComponent(AddEmployeeDialogComponent);
    comp = fixture.componentInstance;
    fixture.detectChanges();
    comp.isLoadingDetails = false;
    input = fixture.nativeElement.querySelector('input[type="tel"]');
  }

  function type(text: string): void {
    input.focus();
    input.value = text;
    input.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: text.slice(-1), bubbles: true }));
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  }

  const phone = () => comp.employeeForm.get('phoneNumber')!;
  const sentPhone = () => (dept.updateEmployee.calls.mostRecent().args[2] as { phoneNumber: string | null }).phoneNumber;
  const addedPhone = () => (dept.addEmployee.calls.mostRecent().args[1] as { phoneNumber: string | null }).phoneNumber;
  const errorShown = () => !!fixture.nativeElement.querySelector('.field-error-msg');
  const fillAllToast = () => toastr.warning.calls.allArgs().some(a => a[0] === 'd3.toast.fillAllRequired');

  afterEach(() => fixture?.destroy());

  // The 5 numbers from the report, exactly as the API returns them.
  for (const legacy of ['10 13561938', '10 346789', '0877667', '8623389', '+201013561938']) {
    it(`"${legacy}": opens valid with no error, saves and sends the stored number unchanged`, () => {
      create({ departmentId: 'd1', employee: employee(legacy) });
      expect(phone().valid).withContext('phone valid on open').toBeTrue();
      expect(comp.employeeForm.valid).toBeTrue();
      expect(errorShown()).toBeFalse();

      comp.saveEmployee();
      expect(dept.updateEmployee).toHaveBeenCalledTimes(1);
      expect(sentPhone()).toBe(legacy);
      expect(fillAllToast()).toBeFalse();
    });
  }

  it('changing only the role saves and keeps the old phone as stored', () => {
    create({ departmentId: 'd1', employee: employee('10 13561938') });
    comp.employeeForm.get('roleIds')!.setValue(['r2']);
    comp.employeeForm.get('roleIds')!.markAsDirty();
    comp.saveEmployee();
    expect(dept.updateEmployee).toHaveBeenCalledTimes(1);
    const body = dept.updateEmployee.calls.mostRecent().args[2] as { roleIds: string[]; phoneNumber: string };
    expect(body.roleIds).toEqual(['r2']);
    expect(body.phoneNumber).toBe('10 13561938');
  });

  it('a too-short typed number: error under the field, no request and no "fill all required" toast', () => {
    create({ departmentId: 'd1', employee: employee('10 13561938') });
    type('12345');
    comp.saveEmployee();
    fixture.detectChanges();
    expect(dept.updateEmployee).not.toHaveBeenCalled();
    expect(phone().hasError('pattern')).toBeTrue();
    expect(errorShown()).toBeTrue();
    expect(toastr.warning).not.toHaveBeenCalled();
  });

  it('an empty required field still shows the "fill all required" toast', () => {
    create({ departmentId: 'd1', employee: employee('10 13561938') });
    comp.employeeForm.get('fullName')!.setValue('');
    comp.saveEmployee();
    expect(dept.updateEmployee).not.toHaveBeenCalled();
    expect(fillAllToast()).toBeTrue();
  });

  it('a Saudi number typed with +966 is sent as before (national form)', () => {
    create({ departmentId: 'd1', employee: employee('10 13561938') });
    type('0501234567');
    expect(phone().valid).toBeTrue();
    comp.saveEmployee();
    expect(sentPhone()).toMatch(/^0?501234567$/);
  });

  it('an Egyptian number typed with +20 selected is sent with its country code', () => {
    create({ departmentId: 'd1', employee: employee(null) });
    (comp as any).iti.setSelectedCountry('eg');
    type('1013561938');
    expect(phone().valid).toBeTrue();
    comp.saveEmployee();
    expect(sentPhone()).toBe('+201013561938');
  });

  it('only switching the country of the stored number counts as a change', () => {
    create({ departmentId: 'd1', employee: employee('10 13561938') });
    (comp as any).iti.setSelectedCountry('eg');
    fixture.detectChanges();
    comp.saveEmployee();
    expect(sentPhone()).toBe('+201013561938');
  });

  it('clearing the phone sends null', () => {
    create({ departmentId: 'd1', employee: employee('10 13561938') });
    type('');
    comp.saveEmployee();
    expect(sentPhone()).toBeNull();
  });

  it('add mode: a typed number is validated and an Egyptian one accepted', () => {
    create({ departmentId: 'd1' });
    comp.employeeForm.patchValue({ fullName: 'Ali Ahmed', email: 'a@x.co', roleIds: ['r1'] });
    type('123');
    expect(phone().invalid).toBeTrue();
    (comp as any).iti.setSelectedCountry('eg');
    type('1013561938');
    expect(phone().valid).toBeTrue();
    comp.saveEmployee();
    expect(addedPhone()).toBe('+201013561938');
  });
});
