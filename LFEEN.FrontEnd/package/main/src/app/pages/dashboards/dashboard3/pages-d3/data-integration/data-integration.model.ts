/**
 * Data integration on the admin panel (TAS-3900), through lfeenAdminAPI:
 * - «طلبات نقل البيانات» (TAS-3855 / TAS-3894): api/admin/data-migration-requests — a host sends his old system's
 *   file, the team prepares the import in his name, the host reviews and runs it with his PIN. Nothing here runs an
 *   import or gives the guests' consent.
 * - «ربط الأعمدة المحفوظ» (TAS-3853 / TAS-3891): api/admin/data-import-profiles — the column mappings hosts' imports
 *   remembered; one can be made general (promote), a general one renamed or switched off, never deleted.
 *
 * Shapes follow Core's DTOs (DataMigrationRequestDto, DataImportReportDto, DataImportProfileAdminItemDto…) and
 * DATA_INTEGRATION_FRONTEND_AR.md sections 4.5–4.10, 4-ح, 4.34–4.35 and 5.
 */

export const DATA_MIGRATION_PERMISSIONS = {
  view: 'DataMigrations.View',
  manage: 'DataMigrations.Manage',
} as const;

export const DATA_IMPORT_PROFILE_PERMISSIONS = {
  view: 'DataImportProfiles.View',
  manage: 'DataImportProfiles.Manage',
} as const;

// ── Migration requests ─────────────────────────────────────────────────────

/** Core's fixed statusKey. */
export type MigrationStatusKey =
  | 'requested' | 'in_progress' | 'ready_for_review' | 'committed' | 'cancelled' | 'expired' | 'unknown';

export const MIGRATION_STATUS_KEYS: MigrationStatusKey[] =
  ['requested', 'in_progress', 'ready_for_review', 'committed', 'cancelled', 'expired'];

/** The list's `status` query: open (requested / in progress / ready, oldest first), all, or Core's enum name. */
export type MigrationFilter = 'open' | 'all' | MigrationStatusKey;

/** statusKey → the enum name the list's `status` query takes (Enum.TryParse on Core). */
const STATUS_QUERY: Record<Exclude<MigrationStatusKey, 'unknown'>, string> = {
  requested: 'Requested',
  in_progress: 'InProgress',
  ready_for_review: 'ReadyForHost',
  committed: 'Committed',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

/** Core's enum name (`status`) → statusKey, for a reply without statusKey. */
const STATUS_FROM_ENUM: Record<string, MigrationStatusKey> = {
  requested: 'requested',
  inprogress: 'in_progress',
  readyforhost: 'ready_for_review',
  committed: 'committed',
  cancelled: 'cancelled',
  expired: 'expired',
};

export const MIGRATION_FILTERS: MigrationFilter[] = ['open', 'all', ...MIGRATION_STATUS_KEYS];

export function migrationStatusQuery(filter: MigrationFilter): string {
  return filter === 'open' || filter === 'all' ? filter : STATUS_QUERY[filter as Exclude<MigrationStatusKey, 'unknown'>] ?? 'open';
}

export function isOpenStatus(key: MigrationStatusKey): boolean {
  return key === 'requested' || key === 'in_progress' || key === 'ready_for_review';
}

export interface MigrationEvent {
  atUtc: string;
  /** `host`, `system`, or the team member's name. */
  actor: string;
  /** requested, taken, file_downloaded, import_prepared, sheet_changed, value_choice_set, row_edited, row_excluded,
   *  ready, cancelled_by_team, cancelled_by_host, committed, import_ended, expired. */
  action: string;
  detail: string | null;
}

export interface MigrationRequest {
  id: string;
  accountId: string | null;
  /** TAS-3973: the account's trade name in the request's language (else the other one, else its reference);
   *  null until the relay sends it — the screens then show accountId. */
  accountName: string | null;
  status: string;
  statusKey: MigrationStatusKey;
  /** The status in the request's language (TAS-3855 update); shown when sent, statusKey drives the logic. */
  statusLabel: string | null;
  notes: string | null;
  sourceSystem: string | null;
  fileName: string;
  fileSizeBytes: number;
  fileKept: boolean;
  /** The import the team prepared; null again when it ended without being run (BUG-5025). */
  importId: string | null;
  assignedTo: string | null;
  canCancel: boolean;
  canReview: boolean;
  closeReason: string | null;
  createdAtUtc: string;
  readyAtUtc: string | null;
  closedAtUtc: string | null;
  expiresAtUtc: string | null;
  /** Details only. */
  events: MigrationEvent[];
}

export interface MigrationPage {
  items: MigrationRequest[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export function unwrapData<T>(res: unknown): T {
  const body = res as { data?: unknown } | null;
  return (body && typeof body === 'object' && 'data' in body && body.data != null ? body.data : res) as T;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

function statusKeyOf(raw: any): MigrationStatusKey {
  const key = str(raw?.statusKey)?.toLowerCase();
  if (key && (MIGRATION_STATUS_KEYS as string[]).includes(key)) return key as MigrationStatusKey;
  const fromEnum = STATUS_FROM_ENUM[(str(raw?.status) ?? '').toLowerCase().replace(/[^a-z]/g, '')];
  return fromEnum ?? 'unknown';
}

export function normalizeRequest(raw: any): MigrationRequest {
  const statusKey = statusKeyOf(raw);
  return {
    id: String(raw?.id ?? ''),
    accountId: str(raw?.accountId),
    accountName: str(raw?.accountName),
    status: str(raw?.status) ?? '',
    statusKey,
    statusLabel: str(raw?.statusLabel),
    notes: str(raw?.notes),
    sourceSystem: str(raw?.sourceSystem),
    fileName: str(raw?.fileName) ?? '',
    fileSizeBytes: Number(raw?.fileSizeBytes) || 0,
    fileKept: raw?.fileKept === true,
    importId: str(raw?.importId),
    assignedTo: str(raw?.assignedTo),
    canCancel: typeof raw?.canCancel === 'boolean' ? raw.canCancel : isOpenStatus(statusKey),
    canReview: raw?.canReview === true,
    closeReason: str(raw?.closeReason),
    createdAtUtc: str(raw?.createdAtUtc) ?? '',
    readyAtUtc: str(raw?.readyAtUtc),
    closedAtUtc: str(raw?.closedAtUtc),
    expiresAtUtc: str(raw?.expiresAtUtc),
    events: (Array.isArray(raw?.events) ? raw.events : [])
      .map((e: any): MigrationEvent => ({
        atUtc: str(e?.atUtc) ?? '',
        actor: str(e?.actor) ?? '',
        action: str(e?.action) ?? '',
        detail: str(e?.detail),
      }))
      .sort((a: MigrationEvent, b: MigrationEvent) => b.atUtc.localeCompare(a.atUtc)),
  };
}

export function normalizeMigrationPage(res: unknown, pageSize: number): MigrationPage {
  const data = unwrapData<any>(res);
  const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  const items = list.map(normalizeRequest);
  const size = Number(data?.pageSize) || pageSize;
  const totalCount = Number(data?.totalCount) || items.length;
  return {
    items,
    pageNumber: Number(data?.pageNumber) || 1,
    pageSize: size,
    totalCount,
    totalPages: Math.max(1, Math.ceil(totalCount / Math.max(1, size))),
  };
}

/**
 * ?page= from the address (BUG-5322): a whole number ≥ 1, else 1 — a fraction such as 1.5 would reach the API as
 * an invalid pageNumber (400), shown as a connection error.
 */
export function pageFromQuery(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/**
 * The last page to step back to when an address asked past it (BUG-5322) — an empty page while the list has rows;
 * null when the page is fine or the list is really empty.
 */
export function lastPageIfBeyond(
  page: { items: unknown[]; totalCount: number; totalPages: number },
  requested: number,
): number | null {
  return !page.items.length && page.totalCount > 0 && requested > page.totalPages ? Math.max(1, page.totalPages) : null;
}

/** What the team may do on a request now (Core decides; these only choose the buttons). */
export interface MigrationActions {
  take: boolean;
  prepareImport: boolean;
  openImport: boolean;
  ready: boolean;
  cancel: boolean;
  download: boolean;
}

export function migrationActions(r: MigrationRequest, canManage: boolean, isMine: boolean): MigrationActions {
  const open = isOpenStatus(r.statusKey);
  const editable = r.statusKey === 'requested' || r.statusKey === 'in_progress';
  return {
    take: canManage && open && !isMine,
    // Requested or in progress with no import: first time, or after the host's import ended unrun (BUG-5025).
    prepareImport: canManage && editable && !r.importId && r.fileKept,
    openImport: !!r.importId,
    ready: canManage && r.statusKey === 'in_progress' && !!r.importId,
    cancel: canManage && open && r.canCancel,
    download: r.fileKept,
  };
}

export function sameAdmin(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? '').trim().toLowerCase();
  return !!x && x === (b ?? '').trim().toLowerCase();
}

// ── The import (same replies as the host's import screens) ─────────────────

export type IssueSeverity = 'Blocking' | 'Warning' | 'Info';

export interface ImportNotice { code: string; message: string; count: number | null; }

export interface ImportTaken {
  column: number; header: string; fieldKey: string; fieldName: string;
  confidence: number; source: string; samples: string[];
}

export interface ImportMissing {
  fieldKey: string; fieldName: string; hint: string | null; level: string; levelLabel: string | null;
  valueForAllRows: string | null;
}

export interface ImportNotUnderstood { column: number; header: string; samples: string[]; keptAsNote: boolean; }

export interface ImportField {
  key: string; name: string; hint?: string | null; type?: string; level?: string; levelLabel?: string | null;
  takenByColumn?: number | null;
}

export interface ImportChoiceValue {
  fileValue: string; rowCount: number; resolvedTo: string | null; resolvedLabel: string | null; automatic: boolean;
}

export interface ImportValueChoice {
  fieldKey: string; fieldName: string; values: ImportChoiceValue[]; options: { id: string; name: string }[];
}

export interface ImportIssueGroup {
  code: string; severity: IssueSeverity; message: string; fieldKey: string | null; fieldName: string | null;
  rowCount: number; sampleRows: number[];
}

export interface ImportSheet {
  sheetId: string; name: string; isHidden: boolean; kind: string; kindLabel: string;
  headerRowNumber: number; rowCount: number; excludedRowCount: number; hiddenRowCount: number;
  importReadinessPercent: number; publishReadinessPercent: number; readyRowCount: number;
  dateOrder: string | null;
  taken: ImportTaken[]; missing: ImportMissing[]; notUnderstood: ImportNotUnderstood[];
  valueChoices: ImportValueChoice[]; issueGroups: ImportIssueGroup[]; availableFields: ImportField[];
  mappingProfile: { name: string; scope: string; matchPercent: number } | null;
}

export interface ImportReport {
  importId: string; status: string; fileName: string; sourceSystem: string | null; version: string | null;
  uploadedAtUtc: string | null; expiresAtUtc: string | null; guestConsentGiven: boolean; canEdit: boolean;
  notices: ImportNotice[]; sheets: ImportSheet[];
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown): number => (typeof v === 'number' && isFinite(v) ? v : Number(v) || 0);

export function normalizeReport(res: unknown): ImportReport {
  const r = unwrapData<any>(res) ?? {};
  return {
    importId: String(r.importId ?? ''),
    status: str(r.status) ?? '',
    fileName: str(r.fileName) ?? '',
    sourceSystem: str(r.sourceSystem),
    version: r.version != null ? String(r.version) : null,
    uploadedAtUtc: str(r.uploadedAtUtc),
    expiresAtUtc: str(r.expiresAtUtc),
    guestConsentGiven: r.guestConsentGiven === true,
    canEdit: r.canEdit === true,
    notices: arr<any>(r.notices).map(n => ({ code: String(n?.code ?? ''), message: String(n?.message ?? ''), count: n?.count ?? null })),
    sheets: arr<any>(r.sheets).map((s): ImportSheet => ({
      sheetId: String(s?.sheetId ?? ''),
      name: str(s?.name) ?? '',
      isHidden: s?.isHidden === true,
      kind: str(s?.kind) ?? 'Unknown',
      kindLabel: str(s?.kindLabel) ?? str(s?.kind) ?? '',
      headerRowNumber: num(s?.headerRowNumber),
      rowCount: num(s?.rowCount),
      excludedRowCount: num(s?.excludedRowCount),
      hiddenRowCount: num(s?.hiddenRowCount),
      importReadinessPercent: num(s?.importReadinessPercent),
      publishReadinessPercent: num(s?.publishReadinessPercent),
      readyRowCount: num(s?.readyRowCount),
      dateOrder: str(s?.dateOrder),
      taken: arr<any>(s?.taken).map(t => ({ ...t, column: num(t?.column), confidence: num(t?.confidence), samples: arr<string>(t?.samples) })),
      missing: arr<ImportMissing>(s?.missing),
      notUnderstood: arr<any>(s?.notUnderstood).map(n => ({ ...n, column: num(n?.column), samples: arr<string>(n?.samples), keptAsNote: n?.keptAsNote === true })),
      valueChoices: arr<any>(s?.valueChoices).map(v => ({ ...v, values: arr(v?.values), options: arr(v?.options) })),
      issueGroups: arr<any>(s?.issueGroups).map(g => ({ ...g, rowCount: num(g?.rowCount), sampleRows: arr<number>(g?.sampleRows) })),
      availableFields: arr<ImportField>(s?.availableFields),
      mappingProfile: s?.mappingProfile ?? null,
    })),
  };
}

/** A sheet's column decision: a field key, `ignore`, `note`, or null (undecided). */
export type ColumnDecision = string | null;

export interface SheetChange {
  kind?: string;
  headerRowNumber?: number;
  columns?: Record<string, ColumnDecision>;
  valuesForAllRows?: Record<string, string | null>;
  dateOrder?: 'DayFirst' | 'MonthFirst';
}

export type RowsFilter = 'all' | 'ready' | 'blocking' | 'warnings' | 'excluded' | 'hidden';
export const ROWS_FILTERS: RowsFilter[] = ['all', 'ready', 'blocking', 'warnings', 'excluded', 'hidden'];

export interface RowsQuery {
  filter?: RowsFilter;
  code?: string | null;
  fieldKey?: string | null;
  pageNumber?: number;
  pageSize?: number;
}

export interface ImportRowField {
  key: string; name: string; type: string; level: string; column: number | null;
  maxLength: number | null; min: number | null; max: number | null; isChoice: boolean;
}

export interface ImportCell {
  fieldKey: string; fileValue: string | null; editedValue: string | null; isEdited: boolean;
  value: string | null; displayValue: string | null; fromValueForAllRows: boolean;
}

export interface ImportRowIssue { code: string; severity: IssueSeverity; message: string; fieldKey: string | null; }

export interface ImportRow {
  rowNumber: number; isHidden: boolean; isExcluded: boolean; isReady: boolean;
  cells: ImportCell[]; issues: ImportRowIssue[];
}

export interface ImportRowsPage {
  version: string | null; canEdit: boolean; filter: string;
  pageNumber: number; pageSize: number; totalCount: number; totalPages: number;
  counts: Record<RowsFilter, number>;
  fields: ImportRowField[];
  rows: ImportRow[];
}

export function normalizeRows(res: unknown): ImportRowsPage {
  const r = unwrapData<any>(res) ?? {};
  const counts = r.counts ?? {};
  return {
    version: r.version != null ? String(r.version) : null,
    canEdit: r.canEdit === true,
    filter: str(r.filter) ?? 'all',
    pageNumber: num(r.pageNumber) || 1,
    pageSize: num(r.pageSize) || 50,
    totalCount: num(r.totalCount),
    totalPages: Math.max(1, num(r.totalPages)),
    counts: Object.fromEntries(ROWS_FILTERS.map(f => [f, num(counts[f])])) as Record<RowsFilter, number>,
    fields: arr<ImportRowField>(r.fields),
    rows: arr<any>(r.rows).map(row => ({
      rowNumber: num(row?.rowNumber),
      isHidden: row?.isHidden === true,
      isExcluded: row?.isExcluded === true,
      isReady: row?.isReady === true,
      cells: arr<ImportCell>(row?.cells),
      issues: arr<ImportRowIssue>(row?.issues),
    })),
  };
}

export type PreviewAction = 'Create' | 'Link' | 'Blocked' | 'Skipped';

export interface ImportPreviewSheet {
  sheetId: string; name: string; kind: string; kindLabel: string;
  toCreate: number; toLink: number; blocked: number; skipped: number; withWarnings: number;
  rows: { rowNumber: number; action: PreviewAction; targetName: string | null; issues: ImportRowIssue[] }[];
}

export interface ImportPreview {
  version: string | null; isSample: boolean; notices: ImportNotice[]; sheets: ImportPreviewSheet[];
}

export function normalizePreview(res: unknown): ImportPreview {
  const r = unwrapData<any>(res) ?? {};
  return {
    version: r.version != null ? String(r.version) : null,
    isSample: r.isSample === true,
    notices: arr<ImportNotice>(r.notices),
    sheets: arr<any>(r.sheets).map(s => ({
      sheetId: String(s?.sheetId ?? ''),
      name: str(s?.name) ?? '',
      kind: str(s?.kind) ?? '',
      kindLabel: str(s?.kindLabel) ?? str(s?.kind) ?? '',
      toCreate: num(s?.toCreate), toLink: num(s?.toLink), blocked: num(s?.blocked),
      skipped: num(s?.skipped), withWarnings: num(s?.withWarnings),
      rows: arr<any>(s?.rows).map(row => ({
        rowNumber: num(row?.rowNumber),
        action: (str(row?.action) ?? 'Create') as PreviewAction,
        targetName: str(row?.targetName),
        issues: arr<ImportRowIssue>(row?.issues),
      })),
    })),
  };
}

// ── Saved column mappings ─────────────────────────────────────────────────

export type ProfileScope = 'account' | 'platform';
export type ProfileScopeFilter = 'all' | ProfileScope;
export const PROFILE_SCOPE_FILTERS: ProfileScopeFilter[] = ['all', 'account', 'platform'];
export const PROFILE_KINDS = ['Properties', 'Units', 'Customers', 'Bookings', 'Staff'] as const;
export const PROFILE_NAME_MAX = 100;

export interface ImportProfile {
  id: string;
  accountId: string | null;
  /** TAS-4095: the account's trade name in the request's language (else the other one, else its reference);
   *  null on a general mapping — and from a relay that doesn't send it yet (the screens then show accountId). */
  accountName: string | null;
  scope: ProfileScope;
  kind: string;
  name: string;
  columns: number;
  mappedFields: number;
  usedCount: number;
  accountsWithSameColumns: number;
  isActive: boolean;
  promotedFromId: string | null;
  promotedBy: string | null;
  updatedAtUtc: string | null;
  lastUsedAtUtc: string | null;
}

/** fieldName comes in the request's language (Accept-Language), «تجاهل» / «ملاحظة» included (TAS-4095). */
export interface ImportProfileColumn { title: string; fieldKey: string; fieldName: string; }

/** The account a saved mapping belongs to, as the screens show it (TAS-4095). */
export type ProfileAccountLabel =
  | { kind: 'name'; text: string }
  | { kind: 'general' }
  | { kind: 'id'; text: string }
  | { kind: 'none' };

export function profileAccountLabel(p: Pick<ImportProfile, 'scope' | 'accountId' | 'accountName'>): ProfileAccountLabel {
  if (p.accountName) return { kind: 'name', text: p.accountName };
  if (p.scope === 'platform') return { kind: 'general' };
  // An account's mapping from a relay that doesn't send the name yet: its id, as before.
  return p.accountId ? { kind: 'id', text: p.accountId } : { kind: 'none' };
}

/**
 * The field a column maps to, as the server named it. Null only when the server sent no name of its own (a relay
 * older than TAS-4095 echoes the key) for `ignore` / `note` — the screen then uses its own words, as before.
 */
export function profileFieldName(m: ImportProfileColumn): string | null {
  const own = m.fieldName && m.fieldName !== m.fieldKey;
  if (own) return m.fieldName;
  return m.fieldKey === 'ignore' || m.fieldKey === 'note' ? null : m.fieldName || m.fieldKey;
}

export interface ImportProfileDetail { profile: ImportProfile; mapping: ImportProfileColumn[]; }

export interface ImportProfilePage {
  items: ImportProfile[]; pageNumber: number; pageSize: number; totalCount: number; totalPages: number;
}

export interface ProfileListQuery {
  scope?: ProfileScopeFilter;
  kind?: string | null;
  accountId?: string | null;
  pageNumber?: number;
  pageSize?: number;
}

export function normalizeProfile(raw: any): ImportProfile {
  return {
    id: String(raw?.id ?? ''),
    accountId: str(raw?.accountId),
    accountName: str(raw?.accountName),
    scope: (str(raw?.scope) ?? '').toLowerCase() === 'platform' ? 'platform' : 'account',
    kind: str(raw?.kind) ?? '',
    name: str(raw?.name) ?? '',
    columns: num(raw?.columns),
    mappedFields: num(raw?.mappedFields),
    usedCount: num(raw?.usedCount),
    accountsWithSameColumns: num(raw?.accountsWithSameColumns),
    isActive: raw?.isActive !== false,
    promotedFromId: str(raw?.promotedFromId),
    promotedBy: str(raw?.promotedBy),
    updatedAtUtc: str(raw?.updatedAtUtc),
    lastUsedAtUtc: str(raw?.lastUsedAtUtc),
  };
}

export function normalizeProfilePage(res: unknown, pageSize: number): ImportProfilePage {
  const data = unwrapData<any>(res);
  const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  const items = list.map(normalizeProfile);
  const size = Number(data?.pageSize) || pageSize;
  const totalCount = Number(data?.totalCount) || items.length;
  return {
    items,
    pageNumber: Number(data?.pageNumber) || 1,
    pageSize: size,
    totalCount,
    totalPages: Math.max(1, Math.ceil(totalCount / Math.max(1, size))),
  };
}

export function normalizeProfileDetail(res: unknown): ImportProfileDetail {
  const data = unwrapData<any>(res) ?? {};
  // Core sends { profile, mapping }; a flat item is accepted too.
  const profile = normalizeProfile(data.profile ?? data);
  const mapping = arr<any>(data.mapping).map(m => ({
    title: String(m?.title ?? ''),
    fieldKey: String(m?.fieldKey ?? ''),
    fieldName: String(m?.fieldName ?? m?.fieldKey ?? ''),
  }));
  return { profile, mapping };
}

// ── Errors ────────────────────────────────────────────────────────────────

export const STALE_STATE = 'STALE_STATE';

export function errorCodeOf(err: any): string {
  const body = err?.error;
  return String(body?.errorCode ?? body?.code ?? '').trim();
}
