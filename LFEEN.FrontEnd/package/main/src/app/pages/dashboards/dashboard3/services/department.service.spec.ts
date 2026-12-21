import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import {
  DepartmentService,
  RolePermissionsState,
  conflictMessage,
  isConcurrencyConflict,
  readConcurrencyStamp,
  readPermissionsVersion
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


describe('DepartmentService — Host/Ride split (TAS-3649)', () => {
  let service: DepartmentService;
  let http: HttpTestingController;
  const rolesUrl = `${environment.apiBaseUrl}/api/roles`;
  const domainConflict = {
    success: false,
    message: 'حدث تعارض بسبب تعديل متزامن على الصلاحيات أو الأدوار من مستخدم آخر، يرجى إعادة المحاولة.',
    errorCode: 'PERMISSION_DOMAIN_CONCURRENCY_CONFLICT'
  };
  const conflict409 = { status: 409, statusText: 'Conflict' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DepartmentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('handles the domain 409 like the other conflicts (show the message, reload)', () => {
    expect(isConcurrencyConflict({ status: 409, error: domainConflict })).toBeTrue();
    expect(isConcurrencyConflict({ status: 409, error: { errorCode: 'ROLE_PERMISSIONS_CONFLICT' } })).toBeTrue();
    expect(conflictMessage({ status: 409, error: domainConflict }, 'fb')).toBe(domainConflict.message);
  });

  it('never resends a request after a domain 409 (API guide 12.6)', fakeAsync(() => {
    let error: any;
    service.deleteRole('r1').subscribe({ error: (e) => (error = e) });
    http.expectOne(`${rolesUrl}/r1`).flush(domainConflict, conflict409);
    tick(5000);
    http.expectNone(`${rolesUrl}/r1`);
    expect(error?.status).toBe(409);
  }));

  it('reads permissionsVersion from the role permissions list and sends it back', () => {
    let version: number | null | undefined;
    service.getRolePermissionsWithVersion('r1').subscribe(r => (version = r.permissionsVersion));
    http.expectOne(`${rolesUrl}/r1/permissions?page=1&pageSize=100`)
      .flush({ data: [], totalPages: 1, permissionsVersion: 7 });
    expect(version).toBe(7);

    service.replaceRolePermissions('r1', ['p1'], null, 7).subscribe();
    const req = http.expectOne(`${rolesUrl}/r1/permissions`);
    expect(req.request.body).toEqual({ permissionIds: ['p1'], expectedPermissionsVersion: 7 });
    req.flush({ success: true, permissionsVersion: 8 });
  });

  it('sends the request exactly as before when the server has no permissionsVersion', () => {
    service.replaceRolePermissions('r1', ['p1'], 'stamp-a', null).subscribe();
    const req = http.expectOne(`${rolesUrl}/r1/permissions`);
    expect(req.request.body).toEqual({ permissionIds: ['p1'], expectedConcurrencyStamp: 'stamp-a' });
    req.flush({ success: true });
  });

  it('reads permissionsVersion only when it is a number', () => {
    expect(readPermissionsVersion({ permissionsVersion: 3 })).toBe(3);
    expect(readPermissionsVersion({ data: { permissionsVersion: 4 } })).toBe(4);
    expect(readPermissionsVersion({ permissionsVersion: '3' })).toBeNull();
    expect(readPermissionsVersion({ success: true })).toBeNull();
    expect(readPermissionsVersion(null)).toBeNull();
  });

  it('sends allowsBothDomains with the role edit when given', () => {
    service.updateRole('r1', {
      nameAr: 'أ', nameEn: 'A', descriptionAr: '', descriptionEn: '', isManagerRole: false, allowsBothDomains: true
    }).subscribe();
    const req = http.expectOne(`${rolesUrl}/r1`);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body.allowsBothDomains).toBeTrue();
    req.flush({});
  });
});
