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
 * BUG-5292: a full name made only of spaces passed [required, minLength(2)] and was sent as
 * fullName: "   "; a name with spaces around it was sent untrimmed. Spaces only now show
 * "name required", " أ " shows "at least 2 characters", and the name is sent trimmed — in add and edit.
 */
describe('AddEmployeeDialog full name spaces (BUG-5292)', () => {
  const employee: Partial<Employee> = {
    userId: 'U1', fullName: 'Ali Ahmed', email: 'a@x.co', phoneNumber: '',
    roles: [{ roleId: 'r1', name: 'Agent' }] as Employee['roles'],
  };

  let fixture: ComponentFixture<AddEmployeeDialogComponent>;
  let comp: AddEmployeeDialogComponent;
  let dept: jasmine.SpyObj<DepartmentService>;

  function create(data: Record<string, unknown>): void {
    dept = jasmine.createSpyObj('DepartmentService', ['getDepartmentRoles', 'getAllDepartmentsForDropdown', 'getEmployeeById', 'updateEmployee', 'addEmployee']);
    dept.getDepartmentRoles.and.returnValue(of([{ id: 'r1', name: 'Agent' }] as any));
    dept.getAllDepartmentsForDropdown.and.returnValue(of([]));
    dept.getEmployeeById.and.returnValue(NEVER as any);
    dept.addEmployee.and.returnValue(of({} as any));
    dept.updateEmployee.and.returnValue(of({} as any));
    TestBed.configureTestingModule({
      imports: [AddEmployeeDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { disableClose: false, close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: DepartmentService, useValue: dept },
      ],
    });
    fixture = TestBed.createComponent(AddEmployeeDialogComponent);
    comp = fixture.componentInstance;
    fixture.detectChanges();
    comp.isLoadingDetails = false;
  }

  const name = () => comp.employeeForm.get('fullName')!;
  const fillAdd = (fullName: string) =>
    comp.employeeForm.patchValue({ fullName, email: 'new@x.co', phoneNumber: '', roleIds: ['r1'] });
  const nameError = () =>
    (fixture.nativeElement.querySelector('.field-error-msg') as HTMLElement | null)?.textContent?.trim();

  afterEach(() => fixture?.destroy());

  it('add: spaces only show "name required" and nothing is sent', () => {
    create({ departmentId: 'd1' });
    fillAdd('   ');
    comp.saveEmployee();
    fixture.detectChanges();
    expect(name().hasError('required')).toBeTrue();
    expect(nameError()).toBe('d3.teamManagement.addEmployeeDialog.validation.nameRequired');
    expect(dept.addEmployee).not.toHaveBeenCalled();
  });

  it('add: one letter between spaces is too short', () => {
    create({ departmentId: 'd1' });
    fillAdd(' أ ');
    comp.saveEmployee();
    fixture.detectChanges();
    expect(name().hasError('minlength')).toBeTrue();
    expect(nameError()).toBe('d3.teamManagement.addEmployeeDialog.validation.nameMinLength');
    expect(dept.addEmployee).not.toHaveBeenCalled();
  });

  it('add: the name is sent without the spaces around it (inner spaces kept)', () => {
    create({ departmentId: 'd1' });
    fillAdd('  نور محمد  ');
    comp.saveEmployee();
    expect(dept.addEmployee).toHaveBeenCalledTimes(1);
    expect((dept.addEmployee.calls.mostRecent().args[1] as { fullName: string }).fullName).toBe('نور محمد');
  });

  it('add: an empty name still shows "name required" as before', () => {
    create({ departmentId: 'd1' });
    fillAdd('');
    comp.saveEmployee();
    expect(name().hasError('required')).toBeTrue();
    expect(dept.addEmployee).not.toHaveBeenCalled();
  });

  it('edit: spaces only are refused and a padded name is sent trimmed', () => {
    create({ departmentId: 'd1', employee });
    name().setValue('   ');
    comp.saveEmployee();
    expect(dept.updateEmployee).not.toHaveBeenCalled();

    name().setValue('  موظف  ');
    comp.saveEmployee();
    expect(dept.updateEmployee).toHaveBeenCalledTimes(1);
    expect((dept.updateEmployee.calls.mostRecent().args[2] as { fullName: string }).fullName).toBe('موظف');
  });

  it('edit: an untouched valid name is sent unchanged', () => {
    create({ departmentId: 'd1', employee });
    comp.saveEmployee();
    expect((dept.updateEmployee.calls.mostRecent().args[2] as { fullName: string }).fullName).toBe('Ali Ahmed');
  });
});
