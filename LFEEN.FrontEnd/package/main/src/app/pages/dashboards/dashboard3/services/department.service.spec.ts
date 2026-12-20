import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import {
  DepartmentService,
  RolePermissionsState,
  conflictMessage,
  isConcurrencyConflict,
  readConcurrencyStamp
} from './department.service';
import { RolePermission } from '../interfaces/department.model';
import { environment } from 'src/environments/environment';

describe('DepartmentService — loading every page', () => {
  let service: DepartmentService;
  let http: HttpTestingController;
  const permissionsUrl = `${environment.apiBaseUrl}/api/permissions`;
  const perm = (i: number) => ({ id: `p${i}`, code: `Perm.${i}` } as unknown as RolePermission);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => perm(from + i));

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DepartmentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads the second page when the catalog has more than 100 permissions', () => {
    let result: RolePermission[] = [];
    service.getPermissions().subscribe(r => (result = r));

    http.expectOne(`${permissionsUrl}?page=1&pageSize=100`)
      .flush({ data: range(1, 100), totalCount: 111, page: 1, nextpage: 2, totalPages: 2 });
    http.expectOne(`${permissionsUrl}?page=2&pageSize=100`)
      .flush({ data: range(101, 111), totalCount: 111, page: 2, nextpage: null, totalPages: 2 });

    expect(result.length).toBe(111);
    expect(result[110].id).toBe('p111');
  });

  it('sends a single request when everything fits in one page', () => {
    let result: RolePermission[] = [];
    service.getPermissions().subscribe(r => (result = r));

    http.expectOne(`${permissionsUrl}?page=1&pageSize=100`)
      .flush({ data: range(1, 5), totalCount: 5, page: 1, nextpage: null, totalPages: 1 });

    expect(result.length).toBe(5);
  });

  it('drops a row that shows up on two pages', () => {
    let result: RolePermission[] = [];
    service.getPermissions().subscribe(r => (result = r));

    http.expectOne(`${permissionsUrl}?page=1&pageSize=100`)
      .flush({ data: range(1, 100), totalCount: 101, page: 1, nextpage: 2, totalPages: 2 });
    http.expectOne(`${permissionsUrl}?page=2&pageSize=100`)
      .flush({ data: [perm(100), perm(101)], totalCount: 101, page: 2, nextpage: null, totalPages: 2 });

    expect(result.length).toBe(101);
  });

  it('loads every page of a role\'s assigned permissions', () => {
    const url = `${environment.apiBaseUrl}/api/roles/r1/permissions`;
    let result: RolePermission[] = [];
    service.getRolePermissions('r1').subscribe(r => (result = r));

    http.expectOne(`${url}?page=1&pageSize=100`)
      .flush({ data: range(1, 100), totalCount: 111, page: 1, nextpage: 2, totalPages: 2 });
    http.expectOne(`${url}?page=2&pageSize=100`)
      .flush({ data: range(101, 111), totalCount: 111, page: 2, nextpage: null, totalPages: 2 });

    expect(result.length).toBe(111);
  });
});

describe('DepartmentService — role permissions version (BUG-3697)', () => {
  let service: DepartmentService;
  let http: HttpTestingController;
  const url = `${environment.apiBaseUrl}/api/roles/r1/permissions`;
  const perm = (i: number) => ({ id: `p${i}` } as unknown as RolePermission);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DepartmentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads concurrencyStamp from the list envelope along with every page', () => {
    let result: RolePermissionsState | undefined;
    service.getRolePermissionsWithVersion('r1').subscribe(r => (result = r));

    http.expectOne(`${url}?page=1&pageSize=100`)
      .flush({ data: [perm(1)], totalPages: 2, concurrencyStamp: 'stamp-a' });
    http.expectOne(`${url}?page=2&pageSize=100`)
      .flush({ data: [perm(2)], totalPages: 2, concurrencyStamp: 'stamp-a' });

    expect(result?.permissions.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(result?.concurrencyStamp).toBe('stamp-a');
  });

  it('gives a null stamp when the server does not send one', () => {
    let result: RolePermissionsState | undefined;
    service.getRolePermissionsWithVersion('r1').subscribe(r => (result = r));
    http.expectOne(`${url}?page=1&pageSize=100`).flush({ data: [perm(1)], totalPages: 1 });
    expect(result?.concurrencyStamp).toBeNull();
  });

  it('sends expectedConcurrencyStamp with the save, unchanged', () => {
    service.replaceRolePermissions('r1', ['p1'], 'stamp-a').subscribe();
    const req = http.expectOne(url);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ permissionIds: ['p1'], expectedConcurrencyStamp: 'stamp-a' });
    req.flush({ success: true, concurrencyStamp: 'stamp-b' });
  });

  it('leaves the field out when there is no stamp, as before', () => {
    service.replaceRolePermissions('r1', ['p1'], null).subscribe();
    const req = http.expectOne(url);
    expect(req.request.body).toEqual({ permissionIds: ['p1'] });
    expect('expectedConcurrencyStamp' in req.request.body).toBeFalse();
    req.flush({ success: true });
  });

  it('recognises the conflict response', () => {
    expect(isConcurrencyConflict({ status: 409, error: { errorCode: 'CONFLICT' } })).toBeTrue();
    expect(isConcurrencyConflict({ status: 409, error: null })).toBeTrue();
    expect(isConcurrencyConflict({ status: 400, error: { errorCode: 'VALIDATION' } })).toBeFalse();
    expect(isConcurrencyConflict({ status: 500 })).toBeFalse();
  });

  it('shows the server conflict message, or the fallback', () => {
    expect(conflictMessage({ error: { message: ' تم التعديل ' } }, 'fb')).toBe('تم التعديل');
    expect(conflictMessage({ error: { message: '' } }, 'fb')).toBe('fb');
    expect(conflictMessage(null, 'fb')).toBe('fb');
  });

  it('reads the stamp only when it is a non-empty string', () => {
    expect(readConcurrencyStamp({ concurrencyStamp: 'abc' })).toBe('abc');
    expect(readConcurrencyStamp({ data: { concurrencyStamp: 'abc' } })).toBe('abc');
    expect(readConcurrencyStamp({ concurrencyStamp: '' })).toBeNull();
    expect(readConcurrencyStamp({ concurrencyStamp: 4 })).toBeNull();
    expect(readConcurrencyStamp({ success: true })).toBeNull();
    expect(readConcurrencyStamp(null)).toBeNull();
  });
});

describe('DepartmentService — employee save (BUG-3697)', () => {
  let service: DepartmentService;
  let http: HttpTestingController;
  const url = `${environment.apiBaseUrl}/api/departments/d1/employees/u1`;
  const fields = { fullName: 'A', email: 'a@x.sa', phoneNumber: null, roleIds: ['r1'] };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DepartmentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends expectedConcurrencyStamp when there is one', () => {
    service.updateEmployee('d1', 'u1', { ...fields, expectedConcurrencyStamp: 's1' }).subscribe();
    const req = http.expectOne(url);
    expect(req.request.body).toEqual({ ...fields, expectedConcurrencyStamp: 's1' });
    req.flush({});
  });

  it('leaves the field out when there is none, as before', () => {
    service.updateEmployee('d1', 'u1', { ...fields, expectedConcurrencyStamp: null }).subscribe();
    const req = http.expectOne(url);
    expect(req.request.body).toEqual(fields);
    req.flush({});
  });
});