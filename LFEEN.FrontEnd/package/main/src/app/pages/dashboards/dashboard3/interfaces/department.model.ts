export interface DepartmentManager {
  id: string;
  fullName: string;
  avatar?: string | null;
}

export interface Department {
  id: string;
  name?: string;
  nameAr?: string;
  nameEn?: string;
  code: string;
  icon: string | null;
  description?: string;
  descriptionAr?: string;
  descriptionEn?: string;
  managers: DepartmentManager[];
  managerId?: string | null;
  managerFullName?: string | null;
  managerAvatar?: string | null;
  employeeCount: number;
  activeManagersCount?: number;
  pendingActivationCount?: number;
  createdAt: string;
  updatedAt: string | null;
}

export interface DepartmentStats {
  totalDepartments: number;
  totalEmployees: number;
  activeManagers: number;
}

export interface PaginatedDepartmentResponse {
  data: Department[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
  stats: DepartmentStats;
}

export interface EmployeeRole {
  id?: string;
  roleId: string;
  name?: string;
  nameAr?: string;
  nameEn?: string;
  description?: string;
  descriptionAr?: string;
  descriptionEn?: string;
  isManagerRole?: boolean;
}

export interface Employee {
  userId: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  isActive: boolean;
  avatar?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  departmentNameAr?: string | null;
  departmentNameEn?: string | null;
  roles: EmployeeRole[];
  /** Returned by the employee details GET only; sent back on update (BUG-3697). */
  concurrencyStamp?: string | null;
}

export interface DeptEmployeeStats {
  totalTeam: number;
  activeManagers: number;
  inactiveEmployees: number;
}

export interface PaginatedEmployeeResponse {
  data: Employee[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
  stats?: DeptEmployeeStats;
}

export interface DepartmentRole {
  id: string;
  name?: string;
  nameAr?: string;
  nameEn?: string;
  description?: string;
  descriptionAr?: string;
  descriptionEn?: string;
  departmentId: string | null;
  departmentName?: string | null;
  departmentNameAr?: string | null;
  departmentNameEn?: string | null;
  isManagerRole: boolean;
  /** TAS-3649: the role may hold Lfeen Host and Ride permissions together. Missing on older APIs. */
  allowsBothDomains?: boolean;
  /**
   * BUG-4472: the server protects the SuperAdmin role (isSystem) and any role the signed-in user holds.
   * canEdit covers rename/details and its permissions; missing on older APIs (then nothing is locked).
   */
  isSystem?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  isDeleted?: boolean;
  createdAt: string;
  updatedAt: string | null;
}

export interface RolePermission {
  id: string;
  permissionGroupId: string;
  permissionGroupName: string;
  code: string;
  name: string;
  nameAr?: string;
  nameEn?: string;
  description: string;
  descriptionAr?: string;
  descriptionEn?: string;
  action: string;
  createdAt: string;
  updatedAt: string | null;
  impliedPermissionIds: string[];
  /** The base (usually "view") permission of its family; the others in the family depend on it. Missing on older APIs. */
  isBase?: boolean;
  /** TAS-3743: "Host" / "Ride" / "General". Missing on older APIs (then nothing is shown or blocked). */
  domain?: string;
}

export interface RolePermissionsResponse {
  data: RolePermission[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
}

export interface RolePayload {
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  departmentId?: string | null;
  isManagerRole: boolean;
  /**
   * TAS-3649: the Host/Ride exemption. Left out when unknown, so the server keeps what it has;
   * turning it on needs Roles.GrantCrossDomain.
   */
  allowsBothDomains?: boolean;
  /** POST api/roles only: permissions granted with the role in the same request (BUG-3702). */
  permissionIds?: string[];
}

export interface EmployeeFormData {
  fullName: string;
  email: string;
  /** Optional in the API: null when the employee has no phone. */
  phoneNumber: string | null;
  roleIds: string[];
}

export interface UpdateEmployeePayload extends EmployeeFormData {
  /** The employee's concurrencyStamp from the details GET; left out → unchecked save (BUG-3697). */
  expectedConcurrencyStamp?: string | null;
}

export interface PermissionGroup {
  id: string;
  name?: string;
  nameAr?: string;
  nameEn?: string;
  description?: string;
  descriptionAr?: string;
  descriptionEn?: string;
  /** Parent group id, or null for a top-level group. Missing on older APIs. */
  parentGroupId?: string | null;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string | null;
}

export interface PermissionGroupPayload {
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
}

export interface PaginatedPermissionGroupResponse {
  data: PermissionGroup[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
}

export interface Permission {
  id: string;
  permissionGroupId: string;
  permissionGroupName: string;
  code: string;
  name?: string;
  nameAr?: string;
  nameEn?: string;
  description?: string;
  descriptionAr?: string;
  descriptionEn?: string;
  action: string;
  /** TAS-3743: "Host" / "Ride" / "General". Missing on older APIs. */
  domain?: string;
  createdAt: string;
  updatedAt: string | null;
}

export interface PermissionPayload {
  permissionGroupId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  action: string;
  /** TAS-3743: POST only — the type can't be changed afterwards (PUT ignores it). */
  domain?: string;
}

export interface PaginatedPermissionsResponse {
  data: Permission[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
}

export interface PermissionDependency {
  sourcePermissionId: string;
  sourcePermissionCode: string;
  sourcePermissionName?: string;
  requiredPermissionId: string;
  requiredPermissionCode: string;
  requiredPermissionName?: string;
  createdAt: string;
}
