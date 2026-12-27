import { Component, Input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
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
 * TAS-3308 (Noor's retest on REL-0980): the roles list /d3/roles did not refresh when a role
 * changed in another tab. It now refreshes quietly, keeping the department filter, the search
 * and the page.
 */

@Component({ selector: 'i-tabler', standalone: true, template: '' })
class IconStub {
  @Input() name = '';
}

const role = (i: number, departmentId: string | null = null) => ({
  id: `r${i}`, name: `Role ${i}`, nameAr: `دور ${i}`, nameEn: `Role ${i}`,
  description: '', descriptionAr: '', descriptionEn: '',
  departmentId, departmentName: departmentId ? 'Dept' : '', departmentNameAr: departmentId ? 'قسم' : '', departmentNameEn: departmentId ? 'Dept' : '',
  isManagerRole: false,
});

describe('TAS-3308 — roles list refreshes after a change in another tab', () => {
  let fixture: ComponentFixture<RolesComponent>;
  let departments: jasmine.SpyObj<DepartmentService>;
  let watched: CrossTabWatch;

  beforeEach(() => {
    departments = jasmine.createSpyObj<DepartmentService>('DepartmentService', ['getAllRolesForDropdown', 'getAllDepartmentsForDropdown']);
    departments.getAllRolesForDropdown.and.returnValue(of(Array.from({ length: 25 }, (_, i) => role(i + 1))) as any);
    departments.getAllDepartmentsForDropdown.and.returnValue(of([]) as any);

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
  });

  it('listens for role changes', () => {
    expect(watched.entities).toEqual(['roles']);
  });

  it('refreshes without the loader and keeps the page and search', () => {
    const c = fixture.componentInstance;
    c.changePage(2);
    departments.getAllRolesForDropdown.and.returnValue(of(Array.from({ length: 26 }, (_, i) => role(i + 1))) as any);

    watched.reload();

    expect(departments.getAllRolesForDropdown).toHaveBeenCalledTimes(2);
    expect(c.isLoading).toBeFalse();
    expect(c.currentPage).toBe(2);
    expect(c.allRoles.length).toBe(26);
  });

  it('keeps the department filter', () => {
    const c = fixture.componentInstance;
    departments.getAllRolesForDropdown.and.returnValue(of([role(1, 'd1'), role(2, null), role(3, 'd1')]) as any);
    watched.reload();
    c.selectDept('d1');
    departments.getAllRolesForDropdown.and.returnValue(of([role(1, 'd1'), role(2, null), role(3, 'd1'), role(4, 'd1')]) as any);

    watched.reload();

    expect(c.selectedDeptFilter).toBe('d1');
    expect(c.roles.map(r => r.id)).toEqual(['r1', 'r3', 'r4']);
  });

  it('steps back a page only when the current one no longer exists', () => {
    const c = fixture.componentInstance;
    c.changePage(3);
    departments.getAllRolesForDropdown.and.returnValue(of(Array.from({ length: 15 }, (_, i) => role(i + 1))) as any);
    watched.reload();
    expect(c.currentPage).toBe(2);
  });

  it('a failed refresh keeps the list as it is', () => {
    const c = fixture.componentInstance;
    departments.getAllRolesForDropdown.and.returnValue(throwError(() => ({ status: 500 })));
    watched.reload();
    expect(c.loadError).toBeFalse();
    expect(c.allRoles.length).toBe(25);
  });

  it('asks instead of reloading while a delete of this tab is running', () => {
    const c = fixture.componentInstance;
    expect(watched.hasUnsavedChanges!()).toBeFalse();
    c.deletingId = 'r1';
    expect(watched.hasUnsavedChanges!()).toBeTrue();
  });
});
