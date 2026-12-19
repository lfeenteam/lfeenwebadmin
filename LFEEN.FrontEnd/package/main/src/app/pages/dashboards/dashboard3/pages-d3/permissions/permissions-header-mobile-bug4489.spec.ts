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
import { PermissionsComponent } from './permissions.component';
import { RolePermissionsComponent } from './role-permissions/role-permissions.component';

/**
 * BUG-4489 (≤767px): the department header card showed a ~200px empty gap — in the column layout
 * the summary's `flex: 1 1 260px` basis became its height — and the manager chip cut the name
 * (from its start in /en, the chip being ltr with no dir="auto").
 */
const DEPT_ID = 'dept-4489';
const ROLE_ID = 'role-4489';
const MANAGER = 'سارة محمد مصطفى';

const dept = {
  id: DEPT_ID, name: 'IT', nameAr: 'تقنية المعلومات', nameEn: 'Information Technology',
  descriptionAr: 'تطوير المنصة', descriptionEn: 'Platform development',
  employeeCount: 5,
  managers: [{ id: 'm1', fullName: 'باسم الحربي' }, { id: 'm2', fullName: MANAGER }],
};

const role = {
  id: ROLE_ID, name: 'IT Manager', nameAr: 'مدير', nameEn: 'IT Manager',
  departmentId: DEPT_ID, isManagerRole: true,
};

const departmentService = {
  getDepartmentById: () => of(dept),
  getDepartmentRoles: () => of([role]),
  getPermissions: () => of([]),
  getAllPermissionGroupsForDropdown: () => of([]),
  getRolePermissionsWithVersion: () => of({ permissions: [], concurrencyStamp: 'x' }),
  getRoleById: () => of(role),
};

function setup<T>(cmp: Type<T>, params: Record<string, string>) {
  TestBed.configureTestingModule({
    imports: [cmp, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: DepartmentService, useValue: departmentService },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(params)), snapshot: { paramMap: convertToParamMap(params) } } },
      { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {} } },
      { provide: PermissionService, useValue: { has: () => true, hasAll: () => true, actions: () => ({ create: true, update: true, delete: true }) } },
      { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
    ],
  });
  const fixture = TestBed.createComponent(cmp);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

/** Style rules (with their declarations) the component registered inside a given max-width media query. */
function mediaRules(maxWidth: string, selectorPart: string): CSSStyleRule[] {
  const found: CSSStyleRule[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSMediaRule) || !rule.conditionText.replace(/\s/g, '').includes(`max-width:${maxWidth}`)) continue;
      for (const inner of Array.from(rule.cssRules)) {
        if (inner instanceof CSSStyleRule && inner.selectorText.includes(selectorPart)) found.push(inner);
      }
    }
  }
  return found;
}

describe('BUG-4489 department header on mobile', () => {
  describe('PermissionsComponent (permissions/:id)', () => {
    it('manager names render with dir="auto" and the full name', () => {
      const { fixture, el } = setup(PermissionsComponent, { id: DEPT_ID });
      const names = Array.from(el.querySelectorAll<HTMLElement>('.manager-chip-name'));
      expect(names.length).toBe(2);
      for (const n of names) expect(n.getAttribute('dir')).toBe('auto');
      expect(names[1].textContent?.trim()).toBe(MANAGER);
      fixture.destroy();
    });

    it('≤767px: the department summary sizes to its content (no 260px basis in the column layout)', () => {
      const { fixture } = setup(PermissionsComponent, { id: DEPT_ID });
      const rules = mediaRules('767px', '.department-summary');
      expect(rules.length).withContext('mobile rule for .department-summary').toBeGreaterThan(0);
      expect(rules.some(r => r.style.flexBasis === 'auto' && r.style.flexGrow === '0')).toBeTrue();
      fixture.destroy();
    });

    it('≤767px: the manager name wraps instead of being cut with an ellipsis', () => {
      const { fixture } = setup(PermissionsComponent, { id: DEPT_ID });
      const rules = mediaRules('767px', '.manager-chip-name');
      expect(rules.some(r => r.style.whiteSpace === 'normal' && r.style.textOverflow === 'clip')).toBeTrue();
      fixture.destroy();
    });
  });

  describe('RolePermissionsComponent (permissions/:id/role/:roleId)', () => {
    it('manager names render with dir="auto"', () => {
      const { fixture, el } = setup(RolePermissionsComponent, { id: DEPT_ID, roleId: ROLE_ID });
      fixture.detectChanges();
      const names = Array.from(el.querySelectorAll<HTMLElement>('.manager-chip-name'));
      expect(names.length).toBe(2);
      for (const n of names) expect(n.getAttribute('dir')).toBe('auto');
      fixture.destroy();
    });

    it('≤768px: the manager name wraps instead of being cut', () => {
      const { fixture } = setup(RolePermissionsComponent, { id: DEPT_ID, roleId: ROLE_ID });
      const rules = mediaRules('768px', '.manager-chip-name');
      expect(rules.some(r => r.style.whiteSpace === 'normal' && r.style.textOverflow === 'clip')).toBeTrue();
      fixture.destroy();
    });
  });
});
