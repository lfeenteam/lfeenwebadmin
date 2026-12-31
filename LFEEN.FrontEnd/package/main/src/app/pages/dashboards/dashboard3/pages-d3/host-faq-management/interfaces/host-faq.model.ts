// Host (merchant) app FAQ — TAS-4121 (the tab) / TAS-4096 (export + bulk upload).
// Core: api/admin/merchant/faqs (admin key), relayed by lfeenAdminAPI (TAS-4121 stage 1).
// The host app and site read the visible ones from GET api/merchant/faqs.
// Reference: EQAMATIK_Backend/Documentation/Faq/HOST_FAQ_BULK_ADMIN_AR.md.

/** What lfeenAdminAPI checks (lower-case, like the session's permission list is compared). */
export const HOST_FAQ_PERMISSIONS = {
  /** The list and the export. */
  view: 'merchantfaqs.view',
  /** Add, edit, show/hide, delete and bulk upload. */
  manage: 'merchantfaqs.manage',
} as const;

export interface HostFaqDto {
  id: string;
  questionAr: string;
  questionEn: string;
  answerAr: string;
  answerEn: string;
  displayOrder: number;
  isActive: boolean;
  createdAtUtc?: string | null;
  updatedAtUtc?: string | null;
}

/** POST and PUT body (same fields for both). */
export interface SaveHostFaqRequest {
  questionAr: string;
  questionEn: string;
  answerAr: string;
  answerEn: string;
  displayOrder: number;
  isActive: boolean;
}

export interface GetHostFaqsParams {
  includeInactive?: boolean;
  search?: string;
}

// Same limits as the Core validator; the server still validates, these only fail fast.
export const HOST_FAQ_QUESTION_MAX_LENGTH = 500;
export const HOST_FAQ_ANSWER_MAX_LENGTH = 4000;
export const HOST_FAQ_ORDER_MIN = 1;
export const HOST_FAQ_ORDER_MAX = 100_000;
/** A bulk upload carries at most this many questions. */
export const HOST_FAQ_BULK_MAX_ITEMS = 200;
/** Rows per page in the tab's table (the list is read whole, paged in the browser). */
export const HOST_FAQ_PAGE_SIZE = 20;

// ── Export / bulk upload (TAS-4093) ────────────────────────────────────────

/** One question as the export writes it and the bulk upload reads it. */
export interface HostFaqBulkItem {
  /** Optional: without it the server matches on the normalized Arabic question, else adds it. */
  id?: string | null;
  questionAr?: string;
  questionEn?: string;
  answerAr?: string;
  answerEn?: string;
  displayOrder?: number;
  isActive?: boolean;
  [extra: string]: unknown;
}

/** GET export — every question (visible and hidden) in the upload shape, plus the state's version. */
export interface HostFaqExportFile {
  version: string;
  exportedAtUtc?: string;
  count?: number;
  items: HostFaqBulkItem[];
}

/** replace = the list is the final set (anything missing is soft-deleted); merge = add / update + deleteIds. */
export type HostFaqBulkMode = 'merge' | 'replace';

/** The exact sentence Core requires to run a replace (dryRun: false). */
export const HOST_FAQ_REPLACE_CONFIRM = 'REPLACE MERCHANT FAQS';

export interface HostFaqBulkRequest {
  mode: HostFaqBulkMode;
  dryRun: boolean;
  version: string;
  confirm?: string;
  items: HostFaqBulkItem[];
  deleteIds?: string[];
}

export const HOST_FAQ_ERROR_CODES = {
  bulkInvalid: 'BULK_FAQ_INVALID',
  stale: 'STALE_STATE',
} as const;
