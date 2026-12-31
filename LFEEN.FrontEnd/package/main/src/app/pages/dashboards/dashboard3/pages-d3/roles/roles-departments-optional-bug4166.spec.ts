import { Component, Input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconChevronLeft, IconChevronRight } from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';
import { DepartmentService } from '../../services/department.service';
import { PermissionService } from '../../services/permission.service';
import { CrossTabSyncService, CrossTabWatch } from 'src/app/services/cross-tab-sync.service';
import { RolesComponent } from './roles.component';

/**
 * BUG-4166 (Noor, TAS-4199): with Roles.View alone, api/roles answered 200 but the page showed
 * "no permission", because the departments read (403 without Departments.View) failed the
 * forkJoin. The departments are now optional; the roles' own failure still shows its error.
 */

@Component({ selector: 'i-tabler', standalone: true, template: '' })
class IconStub {
  @Input() name = '';
}

const role = (i: number, departmentId: string | null = null) => ({
  id: `r${i}`, name: `Role ${i}`, nameAr: `دور ${i}`, nameEn: `Role ${i}`,
  description: '', descriptionAr: '', descriptionEn: '',
  departmentId, departmentName: departmentId ? 'IT' : '', departmentNameAr: departmentId ? 'تقنية المعلومات' : '', departmentNameEn: departmentId ? 'IT' : '',
  isManagerRole: false,
});

const forbidden = () => throwError(() => new HttpErrorResponse({ status: 403 }));

describe('BUG-4166 — roles page with Roles.View alone', () => {
  let fixture: ComponentFixture<RolesComponent>;
  let departments: jasmine.SpyObj<DepartmentService>;
  let watched: CrossTabWatch;

  function create(): RolesComponent {
    TestBed.configureTestingModule({
      imports: [RolesComponent, TranslateModule.forRoot(), NoopAnimationsModule, TablerIconsModule.pick({ IconChevronLeft, IconChevronRight })],
      providers: [
        provideRouter([]),
        { provide: DepartmentService, useValue: departments },
        { provide: PermissionService, useValue: { actions: () => ({ view: true, create: false, update: false, delete: false }), hasAll: () => false } },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
        { provide: CrossTabSyncService, useValue: { watch: (o: CrossTabWatch) => (watched = o) } },
      ],
    });
    TestBed.overrideComponent(RolesComponent, { remove: { imports: [TablerIconsModule] }, add: { imports: [IconStub] } });
    fixture = TestBed.createComponent(RolesComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  beforeEach(() => {
    departments = jasmine.createSpyObj<DepartmentService>('DepartmentService', ['getAllRolesForDropdown', 'getAllDepartmentsForDropdown']);
    departments.getAllRolesForDropdown.and.returnValue(of([role(1, 'd1'), role(2, null), role(3, 'd1')]) as any);
  });

  it('shows the roles when departments answer 403', () => {
    departments.getAllDepartmentsForDropdown.and.returnValue(forbidden());
    const c = create();
    expect(c.loadError).toBeFalse();
    expect(c.loadForbidden).toBeFalse();
    expect(c.isLoading).toBeFalse();
    expect(c.roles.map(r => r.id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('keeps each role\'s department name and the department chips from the roles', () => {
    departments.getAllDepartmentsForDropdown.and.returnValue(forbidden());
    const c = create();
    expect(c.roles[0].departmentName).not.toBe('');
    expect(c.deptChips.map(chip => chip.value)).toEqual(['', 'd1', c.NO_DEPT]);
    c.selectDept('d1');
    expect(c.roles.map(r => r.id)).toEqual(['r1', 'r3']);
  });

  it('any other departments failure does not fail the roles either', () => {
    departments.getAllDepartmentsForDropdown.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    const c = create();
    expect(c.loadError).toBeFalse();
    expect(c.roles.length).toBe(3);
  });

  it('a refresh from another tab also survives a departments 403', () => {
    departments.getAllDepartmentsForDropdown.and.returnValue(forbidden());
    const c = create();
    departments.getAllRolesForDropdown.and.returnValue(of([role(1, 'd1'), role(2, null), role(3, 'd1'), role(4, null)]) as any);
    watched.reload();
    expect(c.allRoles.length).toBe(4);
  });

  it('a refused roles read still says "no permission"', () => {
    departments.getAllRolesForDropdown.and.returnValue(forbidden());
    departments.getAllDepartmentsForDropdown.and.returnValue(of([]) as any);
    const c = create();
    expect(c.loadError).toBeTrue();
    expect(c.loadForbidden).toBeTrue();
    expect(c.roles).toEqual([]);
  });
});
