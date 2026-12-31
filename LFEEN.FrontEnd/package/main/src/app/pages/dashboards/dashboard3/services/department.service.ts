import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, forkJoin, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { rxResource } from '@angular/core/rxjs-interop';
import {
  Department,
  DepartmentStats,
  DeptEmployeeStats,
  PaginatedDepartmentResponse,
  Employee,
  PaginatedEmployeeResponse,
  DepartmentRole,
  RolePermission,
  RolePayload,
  EmployeeFormData,
  UpdateEmployeePayload,
  PermissionGroup,
  PermissionGroupPayload,
  PaginatedPermissionGroupResponse,
  Permission,
  PermissionPayload,
  PaginatedPermissionsResponse,
  PermissionDependency
} from '../interfaces/department.model';
import { LoginService } from './login/login.service';
import { canViewOwnDepartmentOnly, canViewTeamDepartments } from 'src/app/guards/page-access';
import { CoreService } from 'src/app/services/core.service';
import { environment } from 'src/environments/environment';
/** A role's assigned permissions with the stamp the server versions them with (BUG-3697). */
export interface RolePermissionsState {
  permissions: RolePermission[];
  /** null when the server doesn't return one — saves then go unchecked, as before. */
  concurrencyStamp: string | null;
  /** TAS-3649 guide: the list's `permissionsVersion` (a number); null when the server sends none. */
  permissionsVersion: number | null;
}

/** `permissionsVersion` from a response body (top level, or inside a `data` object), or null. */
export function readPermissionsVersion(body: unknown): number | null {
  const b = body as { permissionsVersion?: unknown; data?: unknown } | null | undefined;
  if (typeof b?.permissionsVersion === 'number' && Number.isFinite(b.permissionsVersion)) return b.permissionsVersion;
  const data = b?.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const nested = (data as { permissionsVersion?: unknown }).permissionsVersion;
    if (typeof nested === 'number' && Number.isFinite(nested)) return nested;
  }
  return null;
}

/**
 * `concurrencyStamp` from a response body (top level, or inside a `data` object), or null when
 * missing / empty. The value is opaque: it is sent back exactly as received (BUG-3697).
 */
export function readConcurrencyStamp(body: unknown): string | null {
  const b = body as { concurrencyStamp?: unknown; data?: unknown } | null | undefined;
  const own = b?.concurrencyStamp;
  if (typeof own === 'string' && own !== '') return own;
  const data = b?.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const nested = (data as { concurrencyStamp?: unknown }).concurrencyStamp;
    if (typeof nested === 'string' && nested !== '') return nested;
  }
  return null;
}

/**
 * The save was refused because someone else saved the same record since it was loaded
 * (409 CONFLICT / ROLE_PERMISSIONS_CONFLICT). Nothing was written; the caller shows the server's
 * message and reloads. TAS-3649: PERMISSION_DOMAIN_CONCURRENCY_CONFLICT is handled the same way
 * (the API guide asks for a reload, never an automatic retry).
 */
export function isConcurrencyConflict(err: unknown): boolean {
  const e = err as { status?: number; error?: { errorCode?: string; code?: string } | null } | null;
  const code = e?.error?.errorCode ?? e?.error?.code;
  return e?.status === 409 || code === 'CONFLICT';
}

/** The server's localized conflict message, or `fallback` when it sent none. */
export function conflictMessage(err: unknown, fallback: string): string {
  const message = (err as { error?: { message?: unknown } | null } | null)?.error?.message;
  return typeof message === 'string' && message.trim() ? message.trim() : fallback;
}

@Injectable({
  providedIn: 'root'
})
export class DepartmentService {
  private http = inject(HttpClient);
  private coreService = inject(CoreService);
  private apiUrl = `${environment.apiBaseUrl}/api/departments`;

  /** The Admin API caps pageSize at 100, so a "load everything" list must walk every page. */
  static readonly MAX_PAGE_SIZE = 100;
  /** Safety stop so a broken totalPages can never fire an unbounded number of requests. */
  static readonly MAX_PAGES = 50;

  /**
   * Loads every page of a paginated list and returns all items in order (duplicates by id dropped,
   * in case a row moved between pages while they were loading).
   */
  private fetchAllPages<T extends { id: string }>(baseUrl: string): Observable<T[]> {
    return this.fetchAllPagesWithEnvelope<T>(baseUrl).pipe(map(r => r.items));
  }

  /** Same as fetchAllPages, plus the first page's envelope (for extra fields the list carries, e.g. a version). */
  private fetchAllPagesWithEnvelope<T extends { id: string }>(
    baseUrl: string
  ): Observable<{ items: T[]; first: Record<string, unknown> | null }> {
    const pageSize = DepartmentService.MAX_PAGE_SIZE;
    const pageUrl = (page: number) => `${baseUrl}?page=${page}&pageSize=${pageSize}`;
    type Page = { data?: T[] | null; totalPages?: number | null } & Record<string, unknown>;

    return this.http.get<Page>(pageUrl(1)).pipe(
      switchMap(first => {
        const totalPages = Math.min(Math.max(first?.totalPages ?? 1, 1), DepartmentService.MAX_PAGES);
        if (totalPages <= 1) return of([first]);
        const rest = Array.from({ length: totalPages - 1 }, (_, i) => this.http.get<Page>(pageUrl(i + 2)));
        return forkJoin(rest).pipe(map(pages => [first, ...pages]));
      }),
      map(pages => {
        const seen = new Set<string>();
        const items: T[] = [];
        for (const item of pages.flatMap(p => p?.data ?? [])) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          items.push(item);
        }
        return { items, first: (pages[0] as Record<string, unknown> | null) ?? null };
      })
    );
  }

  readonly currentPage = signal(1);
  readonly pageSize = signal(9);

  private readonly loginService = inject(LoginService);
  /**
   * BUG-3704: an admin with only OperationAudits.View would get 403 from both lists below.
   * Their request is then `undefined`, which keeps the resources idle (no call, no error).
   */
  readonly listsAllowed = computed(() => canViewTeamDepartments(this.loginService.permissions()));
  /**
   * BUG-4166: IT.View / CS.View / Ops.View alone read their own department's employees
   * (departments/{id}/employees) — never the flat departments/employees list.
   */
  readonly ownDepartmentOnly = computed(() => canViewOwnDepartmentOnly(this.loginService.permissions()));

  private readonly _departmentsResource = rxResource({
    request: () => this.listsAllowed()
      ? { page: this.currentPage(), pageSize: this.pageSize(), lang: this.coreService.getOptionsSignal()().language }
      : undefined,
    // Angular never calls the loader for an `undefined` request.
    loader: ({ request }) =>
      this.http.get<PaginatedDepartmentResponse>(
        `${this.apiUrl}?page=${request!.page}&pageSize=${request!.pageSize}`
      )
  });

  readonly departments      = computed(() => this._departmentsResource.value()?.data ?? []);
  readonly totalPages       = computed(() => this._departmentsResource.value()?.totalPages ?? 1);
  readonly totalCount       = computed(() => this._departmentsResource.value()?.totalCount ?? 0);
  readonly isLoading        = this._departmentsResource.isLoading;
  readonly departmentsError = this._departmentsResource.error;
  readonly departmentStats  = computed<DepartmentStats | null>(() => this._departmentsResource.value()?.stats ?? null);

  // The service outlives the page, so a failed load stays failed until reloaded.
  reloadDepartments(): void {
    this._departmentsResource.reload();
  }

  reloadEmployees(): void {
    this._employeesResource.reload();
  }

  goToPage(page: number): void {
    this.currentPage.set(page);
  }

  // ── Employees ──────────────────────────────────────────────
  readonly employeeDeptId = signal<string | null>(null);
  readonly employeeCurrentPage = signal(1);
  readonly employeePageSize = signal(10);
  readonly employeeSearch = signal('');
  readonly employeeRoleId = signal<string | null>(null);

  private readonly _employeesResource = rxResource({
    request: () => this.listsAllowed() || (this.ownDepartmentOnly() && !!this.employeeDeptId()) ? {
      deptId: this.employeeDeptId(),
      page: this.employeeCurrentPage(),
      pageSize: this.employeePageSize(),
      search: this.employeeSearch(),
      roleId: this.employeeRoleId(),
      lang: this.coreService.getOptionsSignal()().language,
    } : undefined,
    loader: ({ request: req }) => {
      const request = req!; // never `undefined` here: Angular skips the loader for it
      const params = new URLSearchParams({
        page: String(request.page),
        pageSize: String(request.pageSize)
      });
      if (request.search) params.set('search', request.search);
      if (request.roleId) params.set('roleId', request.roleId);

      const url = request.deptId
        ? `${this.apiUrl}/${request.deptId}/employees?${params}`
        : `${this.apiUrl}/employees?${params}`;

      return this.http.get<PaginatedEmployeeResponse>(url);
    }
  });

  readonly employees = computed(() => this._employeesResource.value()?.data ?? []);
  readonly employeeTotalPages = computed(() => this._employeesResource.value()?.totalPages ?? 1);
  readonly employeeTotalCount = computed(() => this._employeesResource.value()?.totalCount ?? 0);
  readonly isLoadingEmployees = this._employeesResource.isLoading;
  readonly employeesError = this._employeesResource.error;
  readonly deptEmployeeStats = computed<DeptEmployeeStats | null>(() => this._employeesResource.value()?.stats ?? null);

  loadEmployeesForDept(deptId: string | null): void {
    this.employeeDeptId.set(deptId);
    this.employeeCurrentPage.set(1);
    // Always force-reload: on first page load the resource may be in an error/stale
    // state from the initial null-dept request, so we can't rely solely on signal reactivity
    this._employeesResource.reload();
  }

  setEmployeeSearch(search: string): void {
    this.employeeSearch.set(search);
    this.employeeCurrentPage.set(1);
  }

  setEmployeeRoleId(roleId: string | null): void {
    this.employeeRoleId.set(roleId);
    this.employeeCurrentPage.set(1);
  }

  setEmployeeDeptFilter(deptId: string | null): void {
    this.employeeDeptId.set(deptId);
    this.employeeCurrentPage.set(1);
  }

  goToEmployeePage(page: number): void {
    this.employeeCurrentPage.set(page);
  }

  getDepartmentById(id: string): Observable<Department> {
    return this.http.get<Department>(`${this.apiUrl}/${id}`);
  }

  getDepartmentEmployees(id: string): Observable<Employee[]> {
    return this.http.get<Employee[]>(`${this.apiUrl}/${id}/employees`);
  }

  getAllEmployees(): Observable<Employee[]> {
    return this.http.get<Employee[]>(`${this.apiUrl}/employees`);
  }

  getEmployeeCountForRole(roleId: string): Observable<number> {
    return this.http.get<PaginatedEmployeeResponse>(
      `${this.apiUrl}/employees?page=1&pageSize=1&roleId=${roleId}`
    ).pipe(
      map(res => res.totalCount)
    );
  }

  getAllDepartmentsForDropdown(): Observable<Department[]> {
    return this.fetchAllPages<Department>(this.apiUrl);
  }

  getDepartmentRoles(id: string): Observable<DepartmentRole[]> {
    return this.http.get<{ data: DepartmentRole[] }>(`${this.apiUrl}/${id}/roles`).pipe(
      map(res => res.data)
    );
  }

  getAllRolesForDropdown(): Observable<DepartmentRole[]> {
    return this.fetchAllPages<DepartmentRole>(this.rolesApiUrl);
  }

  addEmployee(id: string, employeeData: EmployeeFormData): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${id}/employees`, employeeData);
  }

  getEmployeeById(userId: string): Observable<Employee> {
    return this.http.get<Employee>(`${this.apiUrl}/employees/${userId}`);
  }

  /**
   * With `expectedConcurrencyStamp` (from getEmployeeById) the server refuses the save with
   * 409 CONFLICT when someone else changed the employee since; without it the save is unchecked (BUG-3697).
   */
  updateEmployee(departmentId: string, userId: string, employee: UpdateEmployeePayload): Observable<unknown> {
    const body: UpdateEmployeePayload = { ...employee };
    if (!body.expectedConcurrencyStamp) delete body.expectedConcurrencyStamp;
    return this.http.put<unknown>(`${this.apiUrl}/${departmentId}/employees/${userId}`, body);
  }

  deleteEmployee(userId: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/employees/${userId}`);
  }

  activateEmployee(userId: string): Observable<void> {
    return this.http.patch<void>(`${this.apiUrl}/employees/${userId}/activate`, {});
  }

  deactivateEmployee(userId: string): Observable<void> {
    return this.http.patch<void>(`${this.apiUrl}/employees/${userId}/deactivate`, {});
  }

  createDepartment(data: { nameAr: string; nameEn: string; code: string; descriptionAr: string; descriptionEn: string; managerId: string }): Observable<any> {
    return this.http.post(this.apiUrl, data);
  }
  // ── Roles ──────────────────────────────────────────────────
  private rolesApiUrl = `${environment.apiBaseUrl}/api/roles`;

  createRole(data: RolePayload): Observable<any> {
    return this.http.post(this.rolesApiUrl, data);
  }

  getRoleById(id: string): Observable<DepartmentRole> {
    return this.http.get<DepartmentRole>(`${this.rolesApiUrl}/${id}`);
  }

  /**
   * TAS-3649: send the role's current `allowsBothDomains` with every edit — the API reads a missing
   * value as false, so a plain rename would otherwise try to switch the Host/Ride exemption off.
   */
  updateRole(id: string, data: RolePayload): Observable<any> {
    return this.http.put(`${this.rolesApiUrl}/${id}`, data);
  }

  deleteRole(id: string): Observable<any> {
    return this.http.delete(`${this.rolesApiUrl}/${id}`);
  }

  /** Every permission assigned to the role (all pages). */
  getRolePermissions(roleId: string): Observable<RolePermission[]> {
    return this.fetchAllPages<RolePermission>(`${this.rolesApiUrl}/${roleId}/permissions`);
  }

  /**
   * Every permission assigned to the role (all pages), plus the role's `concurrencyStamp`
   * (null when the server doesn't send one) so a save can be rejected if someone else changed it (BUG-3697).
   */
  getRolePermissionsWithVersion(roleId: string): Observable<RolePermissionsState> {
    return this.fetchAllPagesWithEnvelope<RolePermission>(`${this.rolesApiUrl}/${roleId}/permissions`).pipe(
      map(({ items, first }) => ({
        permissions: items,
        concurrencyStamp: readConcurrencyStamp(first),
        permissionsVersion: readPermissionsVersion(first)
      }))
    );
  }

  /**
   * Replaces the role's whole assignment with `permissionIds` in one server-side transaction.
   * With `expectedConcurrencyStamp` the server refuses (409 CONFLICT) when the role's permissions
   * changed since that stamp; without it (null/empty) the field isn't sent and the save goes through
   * unchecked, as before.
   */
  replaceRolePermissions(
    roleId: string,
    permissionIds: string[],
    expectedConcurrencyStamp?: string | null,
    expectedPermissionsVersion?: number | null
  ): Observable<{ success?: boolean; concurrencyStamp?: string | null; permissionsVersion?: number | null } | null> {
    const body: { permissionIds: string[]; expectedConcurrencyStamp?: string; expectedPermissionsVersion?: number } = { permissionIds };
    if (expectedConcurrencyStamp) body.expectedConcurrencyStamp = expectedConcurrencyStamp;
    // TAS-3649 guide (3.5 / 8.2): the API versions a role's permissions as a number; sent only when
    // the list answered with one, so an older server gets exactly the request it got before.
    if (typeof expectedPermissionsVersion === 'number') body.expectedPermissionsVersion = expectedPermissionsVersion;
    return this.http.put<{ success?: boolean; concurrencyStamp?: string | null; permissionsVersion?: number | null } | null>(
      `${this.rolesApiUrl}/${roleId}/permissions`, body
    );
  }

  // ── Permissions ────────────────────────────────────────────
  private permissionsApiUrl = `${environment.apiBaseUrl}/api/permissions`;

  /** The whole permission catalog (all pages). */
  getPermissions(): Observable<RolePermission[]> {
    return this.fetchAllPages<RolePermission>(this.permissionsApiUrl);
  }

  // ── Permission Groups ──────────────────────────────────────
  private permissionGroupsApiUrl = `${environment.apiBaseUrl}/api/permission-groups`;

  getPermissionGroups(page: number = 1, pageSize: number = 10): Observable<PaginatedPermissionGroupResponse> {
    return this.http.get<PaginatedPermissionGroupResponse>(
      `${this.permissionGroupsApiUrl}?page=${page}&pageSize=${pageSize}`
    );
  }

  getAllPermissionGroupsForDropdown(): Observable<PermissionGroup[]> {
    return this.fetchAllPages<PermissionGroup>(this.permissionGroupsApiUrl);
  }

  createPermissionGroup(data: PermissionGroupPayload): Observable<PermissionGroup> {
    return this.http.post<PermissionGroup>(this.permissionGroupsApiUrl, data);
  }

  updatePermissionGroup(id: string, data: PermissionGroupPayload): Observable<PermissionGroup> {
    return this.http.put<PermissionGroup>(`${this.permissionGroupsApiUrl}/${id}`, data);
  }

  deletePermissionGroup(id: string): Observable<any> {
    return this.http.delete(`${this.permissionGroupsApiUrl}/${id}`);
  }

  // ── Permission Catalog ─────────────────────────────────────
  getAllPermissions(page: number = 1, pageSize: number = 10): Observable<PaginatedPermissionsResponse> {
    return this.http.get<PaginatedPermissionsResponse>(
      `${this.permissionsApiUrl}?page=${page}&pageSize=${pageSize}`
    );
  }

  getAllPermissionsForDropdown(): Observable<Permission[]> {
    return this.fetchAllPages<Permission>(this.permissionsApiUrl);
  }

  getPermissionById(id: string): Observable<Permission> {
    return this.http.get<Permission>(`${this.permissionsApiUrl}/${id}`);
  }

  createPermission(data: PermissionPayload): Observable<Permission> {
    return this.http.post<Permission>(this.permissionsApiUrl, data);
  }

  updatePermission(id: string, data: PermissionPayload): Observable<Permission> {
    return this.http.put<Permission>(`${this.permissionsApiUrl}/${id}`, data);
  }

  deletePermission(id: string): Observable<any> {
    return this.http.delete(`${this.permissionsApiUrl}/${id}`);
  }

  // ── Permission Dependencies ─────────────────────────────────
  getPermissionDependencies(id: string): Observable<PermissionDependency[]> {
    return this.http.get<PermissionDependency[] | { data: PermissionDependency[] }>(
      `${this.permissionsApiUrl}/${id}/dependencies`
    ).pipe(
      map(res => Array.isArray(res) ? res : (res?.data ?? []))
    );
  }

  getAllPermissionDependencies(): Observable<PermissionDependency[]> {
    return this.http.get<PermissionDependency[] | { data: PermissionDependency[] }>(
      `${this.permissionsApiUrl}/dependencies`
    ).pipe(
      map(res => Array.isArray(res) ? res : (res?.data ?? []))
    );
  }

  addPermissionDependency(id: string, requiredPermissionId: string): Observable<PermissionDependency> {
    return this.http.post<PermissionDependency>(`${this.permissionsApiUrl}/${id}/dependencies`, { requiredPermissionId });
  }

  removePermissionDependency(id: string, requiredPermissionId: string): Observable<any> {
    return this.http.delete(`${this.permissionsApiUrl}/${id}/dependencies/${requiredPermissionId}`);
  }
}
