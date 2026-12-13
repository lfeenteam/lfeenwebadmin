import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import {
  DepartmentService,
  RolePermissionsState,
  isRolePermissionsConflict,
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

  it('reads permissionsVersion from the list envelope along with every page', () => {
    let result: RolePermissionsState | undefined;
    service.getRolePermissionsWithVersion('r1').subscribe(r => (result = r));

    http.expectOne(`${url}?page=1&pageSize=100`)
      .flush({ data: [perm(1)], totalPages: 2, permissionsVersion: 7 });
    http.expectOne(`${url}?page=2&pageSize=100`)
      .flush({ data: [perm(2)], totalPages: 2, permissionsVersion: 7 });

    expect(result?.permissions.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(result?.permissionsVersion).toBe(7);
  });

  it('gives a null version when the server does not send one', () => {
    let result: RolePermissionsState | undefined;
    service.getRolePermissionsWithVersion('r1').subscribe(r => (result = r));
    http.expectOne(`${url}?page=1&pageSize=100`).flush({ data: [perm(1)], totalPages: 1 });
    expect(result?.permissionsVersion).toBeNull();
  });

  it('sends expectedPermissionsVersion with the save (0 included)', () => {
    service.replaceRolePermissions('r1', ['p1'], 0).subscribe();
    const req = http.expectOne(url);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ permissionIds: ['p1'], expectedPermissionsVersion: 0 });
    req.flush({ success: true, permissionsVersion: 1 });
  });

  it('leaves the field out when there is no version, as before', () => {
    service.replaceRolePermissions('r1', ['p1'], null).subscribe();
    const req = http.expectOne(url);
    expect(req.request.body).toEqual({ permissionIds: ['p1'] });
    expect('expectedPermissionsVersion' in req.request.body).toBeFalse();
    req.flush({ success: true });
  });

  it('recognises the conflict response', () => {
    expect(isRolePermissionsConflict({ status: 409, error: { errorCode: 'ROLE_PERMISSIONS_CONFLICT' } })).toBeTrue();
    expect(isRolePermissionsConflict({ status: 409, error: null })).toBeTrue();
    expect(isRolePermissionsConflict({ status: 400, error: { errorCode: 'VALIDATION' } })).toBeFalse();
    expect(isRolePermissionsConflict({ status: 500 })).toBeFalse();
  });

  it('reads the version only when it is a number', () => {
    expect(readPermissionsVersion({ permissionsVersion: 4 })).toBe(4);
    expect(readPermissionsVersion({ permissionsVersion: '4' })).toBeNull();
    expect(readPermissionsVersion({ success: true })).toBeNull();
    expect(readPermissionsVersion(null)).toBeNull();
  });
});
