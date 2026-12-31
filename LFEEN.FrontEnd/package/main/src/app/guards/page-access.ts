import { SidebarItem } from '../pages/dashboards/dashboard3/interfaces/login.model';

// Kept free of component/service imports: app.routes.ts loads this file eagerly.

/**
 * Who may open an admin page (BUG-2496). The backend only lists a page in the sidebar
 * payload when the admin holds that item's `requiredPermission`, and answers 403 to
 * everything else — so a page is open when EITHER:
 *  - its item is in the admin's sidebar payload, OR
 *  - the admin holds any permission of its module (e.g. `Bookings.View` → prefix `bookings`).
 * Either one is enough, so nobody loses a page they can already reach from the menu,
 * while an admin with neither (no permissions at all) is stopped before the page loads.
 */
export interface PageAccessRule {
  /** Sidebar payload keys (searched recursively). A RegExp matches a family of keys. */
  sidebarKeys?: (string | RegExp)[];
  /** Lower-case permission module prefixes, matched as `<prefix>.<anything>`. */
  permissionPrefixes?: string[];
}

// Same pattern sidebar.service.ts uses to send audit-log keys to team management's logs tab.
const AUDIT_LOG_KEY = /audit|^logs?$|(operation|ops|activity)s?[-_]?logs?/i;

const TEAM_MANAGEMENT: PageAccessRule = {
  sidebarKeys: [/^department/, 'admin-users', AUDIT_LOG_KEY],
  // Admins.* opens the employees screen: the API accepts Admins.View for its reads (BUG-4286).
  permissionPrefixes: ['departments', 'adminusers', 'admins', 'operationaudits'],
};

const ROLES: PageAccessRule = {
  sidebarKeys: ['roles'],
  permissionPrefixes: ['roles'],
};

/**
 * The complaints page's permission modules (BUG-4242): each of its tabs has its own —
 * Complaints.*, ClientTickets.*, MerchantTickets.* (hosttickets/tickets are older names
 * of it) and TicketsOverview.View. Holding any of them opens the page; the page then
 * shows only the admin's own tabs (visibleComplaintTabs).
 */
export const COMPLAINT_PERMISSION_PREFIXES = [
  'complaints', 'clienttickets', 'merchanttickets', 'hosttickets', 'tickets', 'ticketsoverview',
];

export const PAGE_ACCESS = {
  dashboard:        { sidebarKeys: ['dashboard'], permissionPrefixes: ['dashboard'] },
  buildings:        { sidebarKeys: ['properties'], permissionPrefixes: ['properties', 'buildings'] },
  units:            { sidebarKeys: ['units'], permissionPrefixes: ['units'] },
  teamManagement:   TEAM_MANAGEMENT,
  // Role editing is reached from both team management and the roles page.
  permissions:      { sidebarKeys: [...TEAM_MANAGEMENT.sidebarKeys!, ...ROLES.sidebarKeys!],
                      permissionPrefixes: [...TEAM_MANAGEMENT.permissionPrefixes!, ...ROLES.permissionPrefixes!] },
  roles:            ROLES,
  settlements:      { sidebarKeys: ['settlements'], permissionPrefixes: ['settlements'] },
  demoAccounts:     { sidebarKeys: ['demo-accounts'], permissionPrefixes: ['demoaccounts'] },
  // Systems, calendar health, channel links and channel issues — all behind ConnectivityPartners.View.
  connectivityPartners: { sidebarKeys: ['connectivity-partners'], permissionPrefixes: ['connectivitypartners'] },
  esim:             { sidebarKeys: ['esim'], permissionPrefixes: ['esim'] },
  banRefunds:       { sidebarKeys: ['ban-refunds'], permissionPrefixes: ['banrefunds'] },
  // TAS-2854: the module's only permission is SearchDemand.View.
  searchDemand:     { sidebarKeys: ['search-demand'], permissionPrefixes: ['searchdemand'] },
  // TAS-2944: the module's only permission is Monitoring.View. The sidebar item is also
  // withheld while Monitoring:Enabled is off — the page then shows "monitoring is off".
  monitoring:       { sidebarKeys: ['monitoring'], permissionPrefixes: ['monitoring'] },
  // TAS-3055: LfeenPayments.View opens the screens; Merchants.Manage / Clients.Manage / Operations
  // show their buttons. The backend withholds the sidebar item while LfeenPayments:Enabled is off.
  lfeenPayments:    { sidebarKeys: ['lfeen-payments'], permissionPrefixes: ['lfeenpayments'] },
  // TAS-2929: FeatureSwitches.View opens the page; FeatureSwitches.Manage shows lock / unlock.
  featureSwitches:  { sidebarKeys: ['feature-switches'], permissionPrefixes: ['featureswitches'] },
  accounts:         { sidebarKeys: ['accounts'], permissionPrefixes: ['accounts'] },
  // TAS-2552: the merchant actions log needs Accounts.View (Sanction / ReleasePayouts include it).
  merchantSanctions: { sidebarKeys: ['merchant-sanctions'], permissionPrefixes: ['accounts'] },
  // TAS-2552 phase 2: Clients.View / Clients.Sanction — Accounts.* gives nothing here.
  clients:          { sidebarKeys: ['clients'], permissionPrefixes: ['clients'] },
  // Its API lives under /api/{accounts|properties|units}/additional-conditions.
  additionalConditions: { sidebarKeys: ['additional-conditions'],
                          permissionPrefixes: ['additionalconditions', 'accounts', 'properties', 'units'] },
  wallet:           { permissionPrefixes: ['wallet'] },
  complaints:       { sidebarKeys: ['complaints'], permissionPrefixes: COMPLAINT_PERMISSION_PREFIXES },
  bookings:         { sidebarKeys: ['bookings'], permissionPrefixes: ['bookings'] },
  contactUs:        { sidebarKeys: ['contact-us', 'contactus', 'contact_us'], permissionPrefixes: ['contactus'] },
  platformOffers:   { sidebarKeys: ['platform-offers'], permissionPrefixes: ['platformoffers', 'offers'] },
  clientFaq:        { sidebarKeys: ['client-faq'], permissionPrefixes: ['clientfaq', 'faq', 'faqs'] },
  callScripts:      { sidebarKeys: ['call-scripts'], permissionPrefixes: ['callscripts'] },
  subscriptions:    { sidebarKeys: ['subscriptions'], permissionPrefixes: ['subscriptions'] },
  // TAS-3900: DataMigrations.View opens the requests, .Manage shows take / prepare / ready / close.
  dataMigrations:   { sidebarKeys: ['data-migration-requests'], permissionPrefixes: ['datamigrations'] },
  // TAS-3900: DataImportProfiles.View opens the saved mappings, .Manage shows promote / rename / switch off.
  dataImportProfiles: { sidebarKeys: ['data-import-profiles'], permissionPrefixes: ['dataimportprofiles'] },
} satisfies Record<string, PageAccessRule>;

export type PageAccessKey = keyof typeof PAGE_ACCESS;

function sidebarHasKey(items: SidebarItem[] | null | undefined, matchers: (string | RegExp)[]): boolean {
  for (const item of items ?? []) {
    const key = item?.key ?? '';
    if (key && matchers.some(m => (typeof m === 'string' ? m === key : m.test(key)))) return true;
    if (sidebarHasKey(item?.children, matchers)) return true;
  }
  return false;
}

/** Exact (case-insensitive) permission check, e.g. `hasPermission(perms, 'settings.manage')`. */
export function hasPermission(permissions: string[] | null | undefined, name: string): boolean {
  const wanted = name.toLowerCase();
  return (permissions ?? []).some(p => (p ?? '').toLowerCase() === wanted);
}

/**
 * Whether the admin holds any permission of the module(s) beyond read-only ones —
 * anything other than `<prefix>.view…` (BUG-2739). Gates create/edit/delete buttons
 * and routes whose exact backend permission name isn't known to the frontend: a
 * view-only admin sees none of them (the API would answer 403), while an admin holding
 * any write permission of the module keeps them whatever that permission is called —
 * the API still refuses an action they lack.
 */
export function canWriteModule(permissions: string[] | null | undefined, prefixes: string | string[]): boolean {
  const list = (Array.isArray(prefixes) ? prefixes : [prefixes]).map(p => p.toLowerCase());
  return (permissions ?? []).some(p => {
    const perm = (p ?? '').toLowerCase();
    return list.some(prefix => perm.startsWith(prefix + '.') && !perm.slice(prefix.length + 1).startsWith('view'));
  });
}

/** Which of a module's write actions the admin may do — one permission per action. */
export interface ModuleActions {
  create: boolean;
  update: boolean;
  delete: boolean;
  activate: boolean;
  deactivate: boolean;
}

/**
 * For modules whose API guards each action with its own permission
 * (`<module>.create` / `.update` / `.delete` / `.activate` / `.deactivate`), e.g.
 * PlatformOffers and ClientFaq. Holding one of them no longer unlocks the others (BUG-4090).
 */
export function moduleActions(permissions: string[] | null | undefined, module: string): ModuleActions {
  const m = module.toLowerCase();
  return {
    create: hasPermission(permissions, `${m}.create`),
    update: hasPermission(permissions, `${m}.update`),
    delete: hasPermission(permissions, `${m}.delete`),
    activate: hasPermission(permissions, `${m}.activate`),
    deactivate: hasPermission(permissions, `${m}.deactivate`),
  };
}

/** Whether the activate/deactivate button of an item is offered: it calls the action for its current state. */
export function canToggleActive(actions: ModuleActions, isActive: boolean): boolean {
  return isActive ? actions.deactivate : actions.activate;
}

/**
 * The one permission the API checks on every review call of a unit, building or
 * account (approve, reject, section decisions, notes…). Other write permissions of
 * the module, e.g. Units.Ban, don't allow reviewing (BUG-4116).
 */
export const REVIEW_PERMISSION = {
  unit: 'units.review',
  property: 'properties.review',
  account: 'accounts.review',
} as const;

/**
 * BUG-4163: GET api/{accounts|properties|units}/additional-conditions accepts the level's own
 * view permission OR AdditionalConditions.View (which reads all three). Other permissions of
 * the module (Accounts.Review, Units.Ban…) don't list them: the API answers 403.
 */
export const ADDITIONAL_CONDITIONS_VIEW_PERMISSION = 'additionalconditions.view';

export const ADDITIONAL_CONDITIONS_SCOPE_VIEW = {
  account: 'accounts.view',
  property: 'properties.view',
  unit: 'units.view',
} as const;

export type ConditionsScope = keyof typeof ADDITIONAL_CONDITIONS_SCOPE_VIEW;

export function canReadConditionsScope(
  permissions: readonly string[] | null | undefined,
  scope: ConditionsScope,
): boolean {
  const perms = permissions as string[] | null | undefined;
  return hasPermission(perms, ADDITIONAL_CONDITIONS_VIEW_PERMISSION)
    || hasPermission(perms, ADDITIONAL_CONDITIONS_SCOPE_VIEW[scope]);
}

/** The levels the admin can list, in display order (account → property → unit). */
export function readableConditionScopes(permissions: readonly string[] | null | undefined): ConditionsScope[] {
  return (['account', 'property', 'unit'] as const).filter(s => canReadConditionsScope(permissions, s));
}

/** Cancelling a booking: POST bookings/{id}/cancel (change-unit is Bookings.Update) (BUG-4116). */
export const BOOKING_CANCEL_PERMISSION = 'bookings.cancel';

/**
 * Managing a complaint against an employee — status, investigator and notes
 * (api/complaints/{id}/status|assign|notes). Ticket permissions (ClientTickets.*,
 * MerchantTickets.*) don't allow it (BUG-4119).
 */
export const COMPLAINTS_MANAGE_PERMISSION = 'complaints.manage';

/**
 * Adding a role sends it with its permissions in one POST /api/roles (permissionIds), which
 * needs Roles.Create alone; Roles.Create also reads the permission catalog (BUG-4286).
 * Roles.Update stays for editing an existing role's permissions.
 */
export const ADD_ROLE_PERMISSIONS = ['roles.create'] as const;

/**
 * IT.Manage / CS.Manage / Ops.Manage: create, edit and assign roles to the employees of the
 * admin's own department. The API refuses any other department with a DepartmentId
 * validation error, which the employee dialog shows (BUG-4286).
 */
export const DEPARTMENT_MANAGE_PERMISSIONS = ['it.manage', 'cs.manage', 'ops.manage'] as const;

/**
 * Employee actions of team management (DepartmentsController employee endpoints, BUG-4286):
 *  - create (POST departments/{id}/employees, enroll): Departments.Create, Admins.Create or *.Manage
 *  - update (PUT departments/{id}/employees/{userId}): Departments.Update or *.Manage
 *  - delete (DELETE departments/employees/{userId}): Departments.Delete or Admins.Delete
 *  - activate / deactivate: Departments.Activate / Departments.Deactivate only (unchanged)
 * Department actions (add a department…) still use moduleActions(perms, 'departments').
 */
export function employeeActions(permissions: string[] | null | undefined): ModuleActions {
  const dept = moduleActions(permissions, 'departments');
  const manages = DEPARTMENT_MANAGE_PERMISSIONS.some(p => hasPermission(permissions, p));
  return {
    create: dept.create || hasPermission(permissions, 'admins.create') || manages,
    update: dept.update || manages,
    delete: dept.delete || hasPermission(permissions, 'admins.delete'),
    activate: dept.activate,
    deactivate: dept.deactivate,
  };
}

export function hasAllPermissions(permissions: readonly string[] | null | undefined, names: readonly string[]): boolean {
  return names.every(name => hasPermission(permissions as string[] | null | undefined, name));
}

// Pages whose data call needs more than their module's view permission (BUG-2739).

/**
 * The maker-checker queue: the API guards adjustments/pending, approve and reject with
 * Wallet.Adjust (BUG-3104). A dedicated Wallet.Approve* permission, should the backend
 * add one for reviewers, is accepted too. The server still refuses approving your own request.
 */
export function canOpenWalletApprovals(permissions: readonly string[] | null | undefined): boolean {
  return (permissions ?? []).some(p => {
    const perm = (p ?? '').toLowerCase();
    return perm === 'wallet.adjust' || perm.startsWith('wallet.approve');
  });
}

/**
 * The one permission DemoSignupLinksController checks on every call (list, batches, create, edit,
 * cancel). It is a base permission of its own: DemoAccounts.Manage / .View don't include it (BUG-4157).
 */
export const DEMO_SIGNUP_LINKS_PERMISSION = 'demosignuplinks.manage';

/** Demo sign-up links (/api/admin/demo-signup-links): the tab, both routes and every action. */
export function canOpenDemoSignupLinks(permissions: readonly string[] | null | undefined): boolean {
  return hasPermission(permissions as string[] | null | undefined, DEMO_SIGNUP_LINKS_PERMISSION);
}

/**
 * TAS-4104: demo requests from ads, campaigns and results (api/admin/demo-leads, api/admin/demo-campaigns).
 * The guide proposes DemoLeads.View for reading and DemoLeads.Manage for approve / reject / assign /
 * campaigns. Until the server sends them to an admin, the tabs and routes stay hidden for everyone,
 * so nothing that works today changes.
 */
export const DEMO_LEADS_VIEW_PERMISSION = 'demoleads.view';
export const DEMO_LEADS_MANAGE_PERMISSION = 'demoleads.manage';

/** Manage includes reading (the screens are useless to a manager otherwise). */
export function canViewDemoLeads(permissions: readonly string[] | null | undefined): boolean {
  const perms = permissions as string[] | null | undefined;
  return hasPermission(perms, DEMO_LEADS_VIEW_PERMISSION) || hasPermission(perms, DEMO_LEADS_MANAGE_PERMISSION);
}

export function canManageDemoLeads(permissions: readonly string[] | null | undefined): boolean {
  return hasPermission(permissions as string[] | null | undefined, DEMO_LEADS_MANAGE_PERMISSION);
}

/**
 * Team management's «هيكل الأقسام» / «كل الموظفين» tabs and every list they load
 * (departments, departments/employees) are under DepartmentsController, which needs
 * Departments.View — or Admins.View, which the API accepts for those reads (BUG-4286).
 * An admin holding only OperationAudits.View reaches the page for its log tab: for them
 * those tabs are hidden and nothing of theirs is requested (BUG-3704).
 * An admin holding only their own department's IT.View / CS.View / Ops.View reads that one
 * department (departments/{id}) and nothing more: the tabs are hidden for them too (BUG-4166).
 * An admin with none of these permissions keeps the page as it was.
 */
export function canViewTeamDepartments(permissions: readonly string[] | null | undefined): boolean {
  const perms = permissions as string[] | null | undefined;
  if (hasPermission(perms, 'departments.view') || hasPermission(perms, 'admins.view')) return true;
  return !hasPermission(perms, 'operationaudits.view') && !holdsOwnDepartmentView(perms);
}

/**
 * BUG-4166: a department's own view permission (department code → permission). Without
 * Departments.View / Admins.View, the API answers GET departments, departments/{id},
 * /{id}/roles and /{id}/employees for the matching department only (another one = 403),
 * and departments/employees not at all.
 */
export const OWN_DEPARTMENT_VIEW_PERMISSIONS = ['it.view', 'cs.view', 'ops.view'] as const;

function holdsOwnDepartmentView(perms: string[] | null | undefined): boolean {
  return OWN_DEPARTMENT_VIEW_PERMISSIONS.some(p => hasPermission(perms, p));
}

/**
 * The admin sees only their own department's page (team-management/:id), not the
 * department structure nor the all-employees list (BUG-4166).
 */
export function canViewOwnDepartmentOnly(permissions: readonly string[] | null | undefined): boolean {
  const perms = permissions as string[] | null | undefined;
  return !canViewTeamDepartments(perms) && holdsOwnDepartmentView(perms);
}

/** Downloading the operation log as CSV: GET operation-audits/export (BUG-4286). */
export const OPERATION_AUDITS_EXPORT_PERMISSION = 'operationaudits.export';

export function canAccessPage(
  rule: PageAccessRule,
  permissions: string[] | null | undefined,
  sidebar: SidebarItem[] | null | undefined,
): boolean {
  if (rule.sidebarKeys?.length && sidebarHasKey(sidebar, rule.sidebarKeys)) return true;
  const prefixes = rule.permissionPrefixes ?? [];
  if (!prefixes.length) return false;
  return (permissions ?? []).some(p => {
    const perm = (p ?? '').toLowerCase();
    return prefixes.some(prefix => perm.startsWith(prefix + '.'));
  });
}
