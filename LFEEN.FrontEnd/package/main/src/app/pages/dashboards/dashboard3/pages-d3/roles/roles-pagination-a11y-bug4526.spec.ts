import { Component, Input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconChevronLeft, IconChevronRight } from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { DepartmentService } from '../../services/department.service';
import { PermissionService } from '../../services/permission.service';
import { RolesComponent } from './roles.component';

/**
 * BUG-4526: the roles page numbers only showed the current page with the "is-on" class,
 * so a screen reader read «1، زر». Each number is now named «الصفحة N» and the current one
 * carries aria-current="page", like the shared pagination.
 */

@Component({ selector: 'i-tabler', standalone: true, template: '' })
class IconStub {
  @Input() name = '';
}

const role = (i: number) => ({
  id: `r${i}`, name: `Role ${i}`, nameAr: `دور ${i}`, nameEn: `Role ${i}`,
  description: '', descriptionAr: '', descriptionEn: '',
  departmentId: null, departmentName: '', departmentNameAr: '', departmentNameEn: '',
  isManagerRole: false,
});

describe('BUG-4526 – Roles: page numbers announce the current page', () => {
  let fixture: ComponentFixture<RolesComponent>;

  function render(roleCount: number) {
    const departments = jasmine.createSpyObj<DepartmentService>('DepartmentService', ['getAllRolesForDropdown', 'getAllDepartmentsForDropdown']);
    departments.getAllRolesForDropdown.and.returnValue(of(Array.from({ length: roleCount }, (_, i) => role(i + 1))) as any);
    departments.getAllDepartmentsForDropdown.and.returnValue(of([]) as any);

    TestBed.configureTestingModule({
      // Child components (e.g. the empty state) import TablerIconsModule too: give it an icon set.
      imports: [RolesComponent, TranslateModule.forRoot(), NoopAnimationsModule, TablerIconsModule.pick({ IconChevronLeft, IconChevronRight })],
      providers: [
        provideRouter([]),
        { provide: DepartmentService, useValue: departments },
        { provide: PermissionService, useValue: { actions: () => ({ view: true, create: false, update: false, delete: false }), hasAll: () => false } },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
      ],
    });
    TestBed.overrideComponent(RolesComponent, { remove: { imports: [TablerIconsModule] }, add: { imports: [IconStub] } });

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', {
      common: { pagination: { page: 'الصفحة {{page}}', previousPage: 'الصفحة السابقة', nextPage: 'الصفحة التالية' } },
    });
    translate.use('ar');

    fixture = TestBed.createComponent(RolesComponent);
    fixture.detectChanges();
  }

  const pageButtons = () => (Array.from(fixture.nativeElement.querySelectorAll('.rp-page')) as HTMLButtonElement[]);
  /** The number buttons only (between "previous" and "next"). */
  const numbers = () => pageButtons().slice(1, -1);
  const current = () => numbers().filter(b => b.getAttribute('aria-current') === 'page').map(b => b.textContent!.trim());

  it('25 roles → 3 pages, each named «الصفحة N»', () => {
    render(25);
    expect(numbers().map(b => b.textContent!.trim())).toEqual(['1', '2', '3']);
    expect(numbers().map(b => b.getAttribute('aria-label'))).toEqual(['الصفحة 1', 'الصفحة 2', 'الصفحة 3']);
  });

  it('only the current page carries aria-current="page" (no attribute on the others)', () => {
    render(25);
    expect(current()).toEqual(['1']);
    expect(numbers()[1].hasAttribute('aria-current')).toBeFalse();
    expect(numbers()[2].hasAttribute('aria-current')).toBeFalse();
  });

  it('going to page 2 moves aria-current and the is-on class together', () => {
    render(25);
    numbers()[1].click();
    fixture.detectChanges();

    expect(current()).toEqual(['2']);
    expect(numbers()[1].classList).toContain('is-on');
    expect(numbers()[0].hasAttribute('aria-current')).toBeFalse();
  });

  it('"next" goes to page 2 and keeps its own name; previous/next never get aria-current', () => {
    render(25);
    const next = pageButtons()[pageButtons().length - 1];
    next.click();
    fixture.detectChanges();

    expect(current()).toEqual(['2']);
    expect(pageButtons()[0].getAttribute('aria-label')).toBe('الصفحة السابقة');
    expect(next.getAttribute('aria-label')).toBe('الصفحة التالية');
    expect(pageButtons()[0].hasAttribute('aria-current')).toBeFalse();
    expect(next.hasAttribute('aria-current')).toBeFalse();
  });

  it('a single page shows no page numbers at all (unchanged)', () => {
    render(5);
    expect(pageButtons().length).toBe(0);
  });
});
