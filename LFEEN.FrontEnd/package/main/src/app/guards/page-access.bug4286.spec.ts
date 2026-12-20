import { firstValueFrom, of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ADD_ROLE_PERMISSIONS, OPERATION_AUDITS_EXPORT_PERMISSION, PAGE_ACCESS,
  canAccessPage, canViewTeamDepartments, employeeActions, hasAllPermissions, hasPermission,
} from './page-access';
import { fallbackOnForbidden } from '../pages/dashboards/dashboard3/utils/transport-error.util';
import { auditExportFileName } from '../pages/dashboards/dashboard3/services/operation-audits.service';

// BUG-4286: six seeded permissions (Admins.Create/Delete, OperationAudits.Export, IT/CS/Ops.Manage)
// now do something in the API; the web follows it.
describe('BUG-4286 employee actions', () => {
  const none = { create: false, update: false, delete: false, activate: false, deactivate: false };

  it('Departments.* keep working exactly as before', () => {
    const all = ['Create', 'Update', 'Delete', 'Activate', 'Deactivate'].map(x => `Departments.${x}`);
    expect(employeeActions(all)).toEqual({ create: true, update: true, delete: true, activate: true, deactivate: true });
    expect(employeeActions(['Departments.View', 'Departments.Activate']))
      .toEqual({ ...none, activate: true });
  });

  it('Admins.Create adds employees, Admins.Delete deletes them — nothing else', () => {
    expect(employeeActions(['Admins.View', 'Admins.Create'])).toEqual({ ...none, create: true });
    expect(employeeActions(['Admins.View', 'Admins.Delete'])).toEqual({ ...none, delete: true });
  });

  it('Admins.View / Admins.Update alone give no employee action', () => {
    expect(employeeActions(['Admins.View', 'Admins.Update'])).toEqual(none);
  });

  it('IT/CS/Ops.Manage add and edit employees, never delete or (de)activate', () => {
    for (const p of ['IT.Manage', 'cs.manage', 'OPS.MANAGE']) {
      expect(employeeActions([p])).toEqual({ ...none, create: true, update: true });
    }
  });

  it('empty / null sessions get nothing', () => {
    expect(employeeActions(null)).toEqual(none);
    expect(employeeActions([])).toEqual(none);
  });
});

describe('BUG-4286 add role', () => {
  it('Roles.Create alone opens «إضافة دور»', () => {
    expect(hasAllPermissions(['Roles.View', 'Roles.Create'], ADD_ROLE_PERMISSIONS)).toBeTrue();
    expect(hasAllPermissions(['Roles.View', 'Roles.Update'], ADD_ROLE_PERMISSIONS)).toBeFalse();
  });
});

describe('BUG-4286 team management access', () => {
  it('Admins.View shows the departments / employees tabs even with OperationAudits.View', () => {
    expect(canViewTeamDepartments(['Admins.View', 'OperationAudits.View'])).toBeTrue();
    // BUG-3704 unchanged: the log permission alone still hides them
    expect(canViewTeamDepartments(['OperationAudits.View'])).toBeFalse();
  });

  it('Admins.* opens the page without its sidebar item', () => {
    expect(canAccessPage(PAGE_ACCESS.teamManagement, ['Admins.View'], [])).toBeTrue();
    expect(canAccessPage(PAGE_ACCESS.teamManagement, ['Roles.View'], [])).toBeFalse();
  });

  it('export needs OperationAudits.Export, not View', () => {
    expect(hasPermission(['OperationAudits.View'], OPERATION_AUDITS_EXPORT_PERMISSION)).toBeFalse();
    expect(hasPermission(['operationaudits.export'], OPERATION_AUDITS_EXPORT_PERMISSION)).toBeTrue();
  });
});

describe('BUG-4286 fallbackOnForbidden', () => {
  it('turns a 403 into the fallback', async () => {
    const res = await firstValueFrom(
      throwError(() => new HttpErrorResponse({ status: 403 })).pipe(fallbackOnForbidden<number[]>([]))
    );
    expect(res).toEqual([]);
  });

  it('passes every other error on', async () => {
    await expectAsync(firstValueFrom(
      throwError(() => new HttpErrorResponse({ status: 500 })).pipe(fallbackOnForbidden<number[]>([]))
    )).toBeRejected();
  });

  it('leaves a success untouched', async () => {
    expect(await firstValueFrom(of([1, 2]).pipe(fallbackOnForbidden<number[]>([])))).toEqual([1, 2]);
  });
});

describe('BUG-4286 audit export file name', () => {
  it('reads the name the API sends', () => {
    expect(auditExportFileName('attachment; filename=operation-audits-20261219-200000.csv'))
      .toBe('operation-audits-20261219-200000.csv');
    expect(auditExportFileName(`attachment; filename="a.csv"; filename*=UTF-8''b%20c.csv`)).toBe('b c.csv');
  });

  it('builds the same pattern when the header is not readable', () => {
    expect(auditExportFileName(null, new Date(2026, 11, 19, 8, 5, 3))).toBe('operation-audits-20261219-080503.csv');
  });
});
