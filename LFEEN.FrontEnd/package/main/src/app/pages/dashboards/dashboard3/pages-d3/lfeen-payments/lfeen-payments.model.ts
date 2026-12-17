import { HttpErrorResponse } from '@angular/common/http';
import { hasPermission } from 'src/app/guards/page-access';
import { riyadhDate } from 'src/app/components/dashboard3/sanctions/sanction-ui.util';
import { formatAppAmount } from 'src/app/utils/locale-format.util';
import { normalizeSearchText } from '../../utils/search-text.util';

/**
 * TAS-3055: Lfeen Payments (TAS-3023) — the payment gateway external systems (first one: the
 * "Sabeel" cashier) use for their merchants. Contract: «عقد لوحة الأدمن — بوابة دفع لفين
 * (الإصدار 1)», relayed by the Admin API under /api/admin/lfeen-payments (TAS-3054).
 * Amounts are halalas (long), dates are UTC and shown in Riyadh time, and every message is
 * keyed on `errorCode` — the server text is always English.
 */

// ===== Merchants (contract §4) =====

export const MERCHANT_STATUSES = ['pending_review', 'active', 'restricted', 'suspended'] as const;
export type MerchantStatus = typeof MERCHANT_STATUSES[number];

export const CAPABILITY_STATES = ['active', 'pending', 'inactive'] as const;
export type CapabilityState = typeof CAPABILITY_STATES[number];

export const CAPABILITIES = ['card', 'mada', 'applePay'] as const;
export type CapabilityKey = typeof CAPABILITIES[number];

export const DOCUMENT_TYPES = ['commercial_registration', 'iban_letter', 'vat_certificate', 'authorized_person_id'] as const;
export type DocumentStatus = 'pending_review' | 'accepted' | 'rejected';

export interface MerchantDocument {
  id: string;
  publicId?: string | null;
  type: string;
  status: DocumentStatus | string;
  rejectionReason?: string | null;
  contentType?: string | null;
  sizeBytes?: number | null;
  createdAtUtc?: string | null;
  reviewedAtUtc?: string | null;
}

export interface PayMerchant {
  id: string;
  publicId?: string | null;
  /** The connected system (client) the merchant belongs to — PayClient.id. */
  clientKey?: string | null;
  reference?: string | null;
  legalName?: string | null;
  displayNameAr?: string | null;
  displayNameEn?: string | null;
  crNumber?: string | null;
  vatNumber?: string | null;
  /** The full IBAN never comes back. */
  ibanLast4?: string | null;
  bankHolderName?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  status: MerchantStatus | string;
  statusReason?: string | null;
  card?: CapabilityState | string | null;
  mada?: CapabilityState | string | null;
  applePay?: CapabilityState | string | null;
  /** Halalas. */
  maxAmount?: number | null;
  /** Halalas, for payment links. */
  maxAmountLink?: number | null;
  /** What the merchant still has to upload (`document.<type>`). */
  requirements?: string[] | null;
  /** Documents not accepted yet — activation needs this empty (or force). */
  missingAcceptedDocuments?: string[] | null;
  documents?: MerchantDocument[] | null;
  returnDomains?: string[] | null;
  createdAtUtc?: string | null;
}

export interface MerchantStatusRequest {
  status: MerchantStatus;
  reason: string | null;
  force: boolean;
}

export type CapabilitiesRequest = Partial<Record<CapabilityKey, CapabilityState>>;

export interface LimitsRequest {
  maxAmount?: number;
  maxAmountLink?: number;
}

// ===== Connected systems (contract §3) =====

export const CLIENT_SCOPES = [
  'merchants.read', 'merchants.write', 'payments.read', 'payments.write', 'refunds.write',
  'customers.write', 'events.read', 'reports.read', 'webhooks.write',
] as const;

export type PayClientStatus = 'Active' | 'Suspended';

export interface PayClientSecret {
  id: string;
  /** Enough to recognise the key — the key itself never comes back here. */
  hint?: string | null;
  createdAtUtc?: string | null;
  /** Set on an older key once a new one is issued (works 24 more hours). */
  expiresAtUtc?: string | null;
  revokedAtUtc?: string | null;
  lastUsedAtUtc?: string | null;
  usable?: boolean | null;
}

export interface PayClient {
  id: string;
  clientId?: string | null;
  name?: string | null;
  status: PayClientStatus | string;
  allowedScopes?: string[] | null;
  suspendedReason?: string | null;
  liveMode?: boolean | null;
  createdAtUtc?: string | null;
  secrets?: PayClientSecret[] | null;
}

/** POST clients / POST clients/{id}/secrets — `secret` is in this reply only, once. */
export interface PayClientWithSecret {
  client: PayClient | null;
  secretId?: string | null;
  secret: string;
}

export interface CreateClientRequest {
  name: string;
  /** Empty = every scope (contract §3.3) — the form never sends it empty by accident. */
  scopes: string[];
}

export interface UpdateClientRequest {
  name?: string;
  scopes?: string[];
  status?: PayClientStatus;
  suspendedReason?: string | null;
}

// ===== Return domains (contract §5) =====

export type ReturnDomainStatus = 'pending_review' | 'active';

export interface ReturnDomain {
  id: string;
  clientKey?: string | null;
  merchantPublicId?: string | null;
  domain: string;
  status: ReturnDomainStatus | string;
  createdAtUtc?: string | null;
}

// ===== Operations (contract §6) =====

export interface Reconciliation {
  date: string;
  fromUtc?: string | null;
  toUtc?: string | null;
  paymentsAmount?: number | null;
  intentsPaidAmount?: number | null;
  paymentsMatchIntents?: boolean | null;
  succeededIntentsWithoutMovement?: unknown[] | null;
  unbalancedLedgerGroups?: unknown[] | null;
  ledgerBalances?: Record<string, number> | null;
  refundsPending?: number | null;
  refundsPendingOverAnHour?: number | null;
  lateRefundsPending?: number | null;
  lateRefundsFailed?: number | null;
  eventsPendingOverAnHour?: number | null;
  eventsDeadLettered?: number | null;
  intentsOpenPastTheirTime?: number | null;
  /** Day checks AND the current state — kept by the API for compatibility; the page no longer reads it. */
  healthy?: boolean | null;
  // BUG-3930 — the day apart from the current state. `ledgerBalances`, `unbalancedLedgerGroups`
  // and the pending counters are as of now (`asOfUtc`), whatever day is asked for.
  /** match && no succeeded intent without movement && no unbalanced group opened on the day. */
  dayHealthy?: boolean | null;
  /** Ledger balances sum to zero && every pending counter is zero (as of now). */
  currentHealthy?: boolean | null;
  asOfUtc?: string | null;
  dayUnbalancedLedgerGroups?: unknown[] | null;
  /** Each account's movement on the day only, in halalas. Empty `{}` on a day with no movement. */
  dayLedgerMovements?: Record<string, number> | null;
}

/** The "pending work" counters, in display order. */
export const RECON_PENDING_KEYS = [
  'refundsPending', 'refundsPendingOverAnHour', 'lateRefundsPending', 'lateRefundsFailed',
  'eventsPendingOverAnHour', 'eventsDeadLettered', 'intentsOpenPastTheirTime',
] as const;

/** BUG-3930 — does the API split the day from the current state? (older builds don't). */
export function reconHasDayFields(r: Reconciliation | null | undefined): boolean {
  return !!r && (typeof r.dayHealthy === 'boolean' || Array.isArray(r.dayUnbalancedLedgerGroups) || isLedgerMap(r.dayLedgerMovements));
}

function isLedgerMap(v: unknown): v is Record<string, number> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function ledgerSum(v: Record<string, number> | null | undefined): number {
  return Object.values(v ?? {}).reduce((s, a) => s + (Number(a) || 0), 0);
}

/** Unbalanced groups of the chosen day. An older API has only the all-time list — the safe stand-in. */
export function reconDayUnbalanced(r: Reconciliation | null | undefined): unknown[] {
  if (!r) return [];
  return Array.isArray(r.dayUnbalancedLedgerGroups) ? r.dayUnbalancedLedgerGroups : (r.unbalancedLedgerGroups ?? []);
}

/** The checks that belong to the chosen day only — never the balances or the pending work. */
export function reconDayChecks(r: Reconciliation | null | undefined): { key: 'match' | 'balanced' | 'movement'; ok: boolean }[] {
  return [
    { key: 'match', ok: r?.paymentsMatchIntents !== false },
    { key: 'balanced', ok: reconDayUnbalanced(r).length === 0 },
    { key: 'movement', ok: (r?.succeededIntentsWithoutMovement ?? []).length === 0 },
  ];
}

/** The day's verdict: the API's `dayHealthy`, or the day checks themselves on an older API. */
export function reconDayHealthy(r: Reconciliation | null | undefined): boolean {
  if (typeof r?.dayHealthy === 'boolean') return r.dayHealthy;
  return reconDayChecks(r).every(c => c.ok);
}

export function reconPendingTotal(r: Reconciliation | null | undefined): number {
  return RECON_PENDING_KEYS.reduce((sum, k) => sum + (Number(r?.[k] ?? 0) || 0), 0);
}

/**
 * The state as of now, the same on every day: balances sum to zero, nothing pending, and no
 * unbalanced group left from any day (`currentHealthy` doesn't cover the all-time list).
 */
export function reconCurrentChecks(r: Reconciliation | null | undefined): { key: 'balances' | 'unbalanced' | 'pending'; ok: boolean }[] {
  return [
    { key: 'balances', ok: ledgerSum(r?.ledgerBalances) === 0 },
    { key: 'unbalanced', ok: (r?.unbalancedLedgerGroups ?? []).length === 0 },
    { key: 'pending', ok: reconPendingTotal(r) === 0 },
  ];
}

export function reconCurrentHealthy(r: Reconciliation | null | undefined): boolean {
  return r?.currentHealthy !== false && reconCurrentChecks(r).every(c => c.ok);
}

/** The day's movement per account, or null when the API doesn't send it (older build). */
export function reconDayMovements(r: Reconciliation | null | undefined): Record<string, number> | null {
  return isLedgerMap(r?.dayLedgerMovements) ? r!.dayLedgerMovements! : null;
}

export const SWEEP_KEYS = [
  'refundsSettled', 'refundsWaiting', 'lateRefundsRecorded', 'lateRefundsResent', 'lateRefundsWaiting',
  'intentsReconciled', 'intentsWaiting', 'idempotencyKeysDeleted', 'sessionsSettled', 'sessionsWaiting',
] as const;

export type SweepResult = Partial<Record<typeof SWEEP_KEYS[number], number>>;

// ===== Error codes =====

export const LFEEN_PAY_ERRORS = {
  clientNotFound: 'PAY_CLIENT_NOT_FOUND',
  clientInvalid: 'PAY_CLIENT_INVALID',
  merchantNotFound: 'PAY_MERCHANT_NOT_FOUND',
  merchantInvalid: 'PAY_MERCHANT_INVALID',
  documentsNotAccepted: 'PAY_MERCHANT_DOCUMENTS_NOT_ACCEPTED',
  documentNotFound: 'PAY_DOCUMENT_NOT_FOUND',
  dateInvalid: 'LFEEN_PAYMENTS_DATE_INVALID',
  // Contract v2 (TAS-3053)
  filterInvalid: 'LFEEN_PAYMENTS_FILTER_INVALID',
  intentNotFound: 'PAY_INTENT_NOT_FOUND',
  eventNotFound: 'PAY_EVENT_NOT_FOUND',
  eventNotDeadLettered: 'PAY_EVENT_NOT_DEAD_LETTERED',
  eventNoEndpoint: 'PAY_EVENT_NO_ENDPOINT',
  eventChanged: 'PAY_EVENT_CHANGED',
} as const;

const KNOWN_CODES = new Set<string>(Object.values(LFEEN_PAY_ERRORS));

/** The API's errorCode (or code), upper-cased; '' when none. */
export function lpErrorCode(err: unknown): string {
  const body = (err as HttpErrorResponse)?.error;
  if (!body || typeof body !== 'object' || body instanceof Blob) return '';
  return String((body as any).errorCode ?? (body as any).code ?? '').toUpperCase();
}

/**
 * The module's switch (LfeenPayments:Enabled) is off: every route answers a bare 404.
 * A 404 that carries one of our codes is a missing record, not a closed module.
 */
export function isModuleOff(err: unknown): boolean {
  return (err as HttpErrorResponse)?.status === 404 && !KNOWN_CODES.has(lpErrorCode(err));
}

/**
 * i18n key for a failed call, or null to fall back to the transport / generic text.
 * `context` = what the screen was acting on: GET documents/{id}/file answers a missing
 * document with PAY_MERCHANT_NOT_FOUND today, which must not read "merchant not found".
 */
export function lpErrorKey(
  err: unknown,
  context: 'merchant' | 'document' | 'client' | 'domain' | 'recon' | 'intent' | 'event' | 'list' = 'merchant',
): string | null {
  const code = lpErrorCode(err);
  const status = (err as HttpErrorResponse)?.status ?? 0;
  switch (code) {
    case LFEEN_PAY_ERRORS.filterInvalid: return 'd3.lfeenPayments.errors.filterInvalid';
    case LFEEN_PAY_ERRORS.intentNotFound: return 'd3.lfeenPayments.errors.intentNotFound';
    case LFEEN_PAY_ERRORS.eventNotFound: return 'd3.lfeenPayments.errors.eventNotFound';
    case LFEEN_PAY_ERRORS.eventNotDeadLettered: return 'd3.lfeenPayments.errors.eventNotDeadLettered';
    case LFEEN_PAY_ERRORS.eventNoEndpoint: return 'd3.lfeenPayments.errors.eventNoEndpoint';
    case LFEEN_PAY_ERRORS.eventChanged: return 'd3.lfeenPayments.errors.eventChanged';
    case LFEEN_PAY_ERRORS.clientNotFound: return 'd3.lfeenPayments.errors.clientNotFound';
    case LFEEN_PAY_ERRORS.clientInvalid: return 'd3.lfeenPayments.errors.clientInvalid';
    case LFEEN_PAY_ERRORS.merchantNotFound:
      return context === 'document' ? 'd3.lfeenPayments.errors.documentNotFound' : 'd3.lfeenPayments.errors.merchantNotFound';
    case LFEEN_PAY_ERRORS.documentNotFound: return 'd3.lfeenPayments.errors.documentNotFound';
    case LFEEN_PAY_ERRORS.merchantInvalid: return 'd3.lfeenPayments.errors.merchantInvalid';
    case LFEEN_PAY_ERRORS.documentsNotAccepted: return 'd3.lfeenPayments.errors.documentsNotAccepted';
    case LFEEN_PAY_ERRORS.dateInvalid: return 'd3.lfeenPayments.errors.dateInvalid';
  }
  if (status === 403) return 'd3.lfeenPayments.errors.forbidden';
  if (status === 404) {
    // A v2 action (event / payment) is only reached from a screen that already loaded, so the
    // module is on: a bare 404 there means the route isn't in the Admin API yet.
    if (isModuleOff(err) && (context === 'event' || context === 'intent')) return 'd3.lfeenPayments.screenUnavailable';
    if (isModuleOff(err) && context !== 'domain') return 'd3.lfeenPayments.errors.moduleOff';
    return context === 'domain' ? 'd3.lfeenPayments.errors.domainNotFound'
      : context === 'intent' ? 'd3.lfeenPayments.errors.intentNotFound'
      : context === 'event' ? 'd3.lfeenPayments.errors.eventNotFound'
      : context === 'document' ? 'd3.lfeenPayments.errors.documentNotFound'
      : context === 'client' ? 'd3.lfeenPayments.errors.clientNotFound'
      : 'd3.lfeenPayments.errors.merchantNotFound';
  }
  return null;
}

/** The request may have reached the server before the reply was lost — don't promise it failed. */
export function isUncertainWrite(err: unknown): boolean {
  const status = (err as HttpErrorResponse)?.status ?? 0;
  return status === 0 || status === 408 || status >= 500;
}

// ===== Who may do what (contract §7) =====

export interface LfeenAbilities {
  manageMerchants: boolean;
  manageClients: boolean;
  operations: boolean;
}

export function lfeenAbilities(permissions: string[] | null | undefined): LfeenAbilities {
  return {
    manageMerchants: hasPermission(permissions, 'lfeenpayments.merchants.manage'),
    manageClients: hasPermission(permissions, 'lfeenpayments.clients.manage'),
    operations: hasPermission(permissions, 'lfeenpayments.operations'),
  };
}

// ===== Money =====

/** Halalas → riyals (for inputs). */
export function halalasToRiyals(h: number | null | undefined): number | null {
  return typeof h === 'number' && Number.isFinite(h) ? h / 100 : null;
}

/**
 * What the admin typed in riyals → halalas, or null when it isn't a positive amount with
 * at most two decimals. Arabic-Indic digits and the Arabic decimal separator are accepted.
 */
export function riyalsToHalalas(input: string | number | null | undefined): number | null {
  if (input == null) return null;
  const text = String(input).trim()
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[٬,\s]/g, '')
    .replace('٫', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const halalas = Math.round(Number(text) * 100);
  return halalas > 0 && Number.isSafeInteger(halalas) ? halalas : null;
}

/**
 * The amounts the API takes for a merchant's limits (core PayMerchantRules: MinAmount and
 * MaxConfigurableAmount) — 1 to 1,000,000 riyals. Outside them PUT …/limits answers 400
 * PAY_MERCHANT_INVALID, so the form checks the same range before sending (BUG-3829).
 */
export const LIMIT_MIN_HALALAS = 100;
export const LIMIT_MAX_HALALAS = 100_000_000;

export function isLimitInRange(halalas: number | null | undefined): boolean {
  return typeof halalas === 'number' && Number.isInteger(halalas)
    && halalas >= LIMIT_MIN_HALALAS && halalas <= LIMIT_MAX_HALALAS;
}

// ===== Display helpers =====

export function merchantName(m: Pick<PayMerchant, 'displayNameAr' | 'displayNameEn' | 'legalName'> | null | undefined, lang: string): string {
  if (!m) return '';
  const first = lang === 'en' ? m.displayNameEn : m.displayNameAr;
  const second = lang === 'en' ? m.displayNameAr : m.displayNameEn;
  return (first?.trim() || second?.trim() || m.legalName?.trim() || '');
}

/** `document.commercial_registration` → `commercial_registration`. */
export function requirementDocType(req: string): string {
  return req.startsWith('document.') ? req.slice('document.'.length) : req;
}

/** i18n key of a document type, or null for one the frontend doesn't know (shown raw). */
export function documentTypeKey(type: string): string | null {
  return (DOCUMENT_TYPES as readonly string[]).includes(type) ? `d3.lfeenPayments.docType.${type}` : null;
}

export function isMerchantStatus(v: unknown): v is MerchantStatus {
  return (MERCHANT_STATUSES as readonly unknown[]).includes(v);
}

export function isCapabilityState(v: unknown): v is CapabilityState {
  return (CAPABILITY_STATES as readonly unknown[]).includes(v);
}

/** A reply that is a whole merchant (review returns one; status / capabilities / limits may). */
export function looksLikeMerchant(v: unknown): v is PayMerchant {
  return !!v && typeof v === 'object' && typeof (v as PayMerchant).id === 'string' && typeof (v as PayMerchant).status === 'string';
}

export function looksLikeClient(v: unknown): v is PayClient {
  return !!v && typeof v === 'object' && typeof (v as PayClient).id === 'string'
    && typeof (v as PayClient).status === 'string' && 'allowedScopes' in (v as object);
}

/** Key state for the keys table. */
export function secretState(s: PayClientSecret, now = Date.now()): 'active' | 'expiring' | 'expired' | 'revoked' {
  if (s.revokedAtUtc) return 'revoked';
  const expires = s.expiresAtUtc ? Date.parse(s.expiresAtUtc) : NaN;
  if (!Number.isNaN(expires)) return expires <= now || s.usable === false ? 'expired' : 'expiring';
  return s.usable === false ? 'expired' : 'active';
}

/** "6f0c1a2b-…" → "6f0c1a2b" — a short stand-in when a system's name isn't known. */
export function shortKey(key: string | null | undefined): string {
  return (key ?? '').split('-')[0] || '—';
}

/** Today's date in Riyadh as yyyy-MM-dd. */
export function riyadhToday(now = new Date()): string {
  return new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** yyyy-MM-dd ± days. */
export function shiftIsoDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isIsoDate(v: string | null | undefined): v is string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * BUG-4030 — the days the reconciliation API accepts (PayReportService.TryRiyadhDay, BUG-3277);
 * anything outside comes back as LFEEN_PAYMENTS_DATE_INVALID.
 */
export const LP_MIN_DAY = '2000-01-01';
export const LP_MAX_DAY = '2100-12-31';

/** A valid yyyy-MM-dd the reconciliation can show: from LP_MIN_DAY up to `today` (never past LP_MAX_DAY). */
export function isReconDay(v: string | null | undefined, today: string): v is string {
  return isIsoDate(v) && v >= LP_MIN_DAY && v <= today && v <= LP_MAX_DAY;
}

/** The Admin API passes the backend body through: `{ success, data }` or the payload itself. */
export function unwrapData<T>(res: unknown): T {
  const body = res as { data?: unknown; success?: unknown } | null;
  return (body && typeof body === 'object' && 'data' in body && ('success' in body || body.data != null)
    ? body.data
    : res) as T;
}

export function unwrapList<T>(res: unknown): T[] {
  const data = unwrapData<unknown>(res);
  if (Array.isArray(data)) return data as T[];
  const items = (data as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? (items as T[]) : [];
}

/**
 * Whether any of `fields` contains `query`, matched like the rest of the admin search: Arabic and
 * Persian digits as Latin («١٠١٠» finds «1010», BUG-3300), case and hamza forms folded. An empty
 * query matches everything.
 */
export function textMatches(fields: readonly (string | null | undefined)[], query: string | null | undefined): boolean {
  const q = normalizeSearchText(query);
  return !q || fields.some(v => normalizeSearchText(v).includes(q));
}

/** Text search over the fields the task names (name, CR, reference) plus the public id. */
export function merchantMatches(m: PayMerchant, query: string): boolean {
  return textMatches([m.displayNameAr, m.displayNameEn, m.legalName, m.crNumber, m.reference, m.publicId], query);
}

/** A UTC timestamp in Riyadh time ("3 ديسمبر 2026، 10:40 م"); '—' when missing. */
export function lpDate(value: string | null | undefined, lang: string, withTime = false): string {
  return riyadhDate(value, lang, withTime);
}

/** Halalas shown as riyals with separators ("50,000" / "97.12"); '—' when missing. */
export function lpRiyals(halalas: number | null | undefined, lang: string): string {
  const r = halalasToRiyals(halalas);
  return r == null ? '—' : formatAppAmount(r, lang, true);
}

// ===== Documents at a glance (merchants list) =====

export type DocSegment = 'ok' | 'review' | 'bad' | 'missing';

export interface MerchantDocsSummary {
  /**
   * complete: nothing left to accept · forced: active although documents aren't accepted ·
   * toUpload: the merchant still has to upload some · rejected: some were rejected ·
   * ready: everything uploaded and waiting for review · notAccepted: anything else not accepted ·
   * unknown: the reply carried no document fields.
   */
  kind: 'complete' | 'forced' | 'toUpload' | 'rejected' | 'ready' | 'notAccepted' | 'unknown';
  /** One per uploaded document, then one per document still to upload. */
  segments: DocSegment[];
  missing: string[];
  toUpload: number;
  rejected: number;
}

export function merchantDocsSummary(m: PayMerchant): MerchantDocsSummary {
  const docs = m.documents ?? [];
  const requirements = (m.requirements ?? []).filter(r => r.startsWith('document.'));
  const missing = m.missingAcceptedDocuments ?? null;
  const rejected = docs.filter(d => d.status === 'rejected').length;
  const inReview = docs.filter(d => d.status === 'pending_review').length;
  const segments: DocSegment[] = [
    ...docs.map((d): DocSegment => (d.status === 'accepted' ? 'ok' : d.status === 'rejected' ? 'bad' : 'review')),
    ...requirements.map((): DocSegment => 'missing'),
  ];
  const base = { segments, missing: missing ?? [], toUpload: requirements.length, rejected };

  if (missing == null && !docs.length && !requirements.length) return { ...base, kind: 'unknown' };
  if (missing != null && missing.length === 0) return { ...base, kind: 'complete' };
  if (m.status === 'active') return { ...base, kind: 'forced' };
  if (requirements.length) return { ...base, kind: 'toUpload' };
  if (rejected) return { ...base, kind: 'rejected' };
  if (inReview) return { ...base, kind: 'ready' };
  return { ...base, kind: 'notAccepted' };
}

// ===== Merchant page: document tiles and the activation journey =====

/** Always CR + IBAN letter, the VAT certificate when there is a VAT number, plus anything the server asks for. */
export function requiredDocTypes(m: PayMerchant): string[] {
  const types = ['commercial_registration', 'iban_letter'];
  if (m.vatNumber) types.push('vat_certificate');
  const asked = [
    ...(m.missingAcceptedDocuments ?? []),
    ...(m.requirements ?? []).filter(r => r.startsWith('document.')).map(requirementDocType),
  ];
  asked.forEach(t => { if (!types.includes(t)) types.push(t); });
  return types;
}

export type DocTileState = 'missing' | 'pending_review' | 'accepted' | 'rejected' | 'notRequired';

export interface DocTile {
  type: string;
  required: boolean;
  /** The newest upload of this type, if any. */
  doc: MerchantDocument | null;
  state: DocTileState;
}

/** One tile per document type: the required ones first, then other uploads, then the VAT certificate when not required. */
export function merchantDocTiles(m: PayMerchant): DocTile[] {
  const required = requiredDocTypes(m);
  const latest = new Map<string, MerchantDocument>();
  [...(m.documents ?? [])]
    .sort((a, b) => Date.parse(a.createdAtUtc ?? '') - Date.parse(b.createdAtUtc ?? ''))
    .forEach(d => latest.set(d.type, d));
  const types = [...required, ...[...latest.keys()].filter(t => !required.includes(t))];
  if (!types.includes('vat_certificate')) types.push('vat_certificate');
  const toUpload = new Set((m.requirements ?? []).filter(r => r.startsWith('document.')).map(requirementDocType));

  return types.map(type => {
    const doc = latest.get(type) ?? null;
    const isRequired = required.includes(type);
    let state: DocTileState;
    if (doc?.status === 'rejected') state = 'rejected';
    else if (toUpload.has(type) && doc?.status !== 'pending_review') state = 'missing';
    else if (doc) state = doc.status === 'accepted' ? 'accepted' : 'pending_review';
    else state = isRequired ? 'missing' : 'notRequired';
    return { type, required: isRequired, doc, state };
  });
}

/** The line under a tile's name: "No VAT number" belongs to the VAT certificate only; any other optional upload is just optional. */
export function docTileHintKey(t: Pick<DocTile, 'type' | 'required'>): string {
  const base = 'd3.lfeenPayments.detail.tile.';
  if (t.required) return base + 'requiredHint';
  return base + (t.type === 'vat_certificate' ? 'noVatHint' : 'optionalHint');
}

export type StepState = 'done' | 'current' | 'todo' | 'warn' | 'bad';

export interface MerchantJourney {
  upload: { state: StepState; uploaded: number; total: number };
  review: { state: StepState; accepted: number; total: number; rejected: number };
  activation: { state: StepState; kind: 'active' | 'forced' | 'restricted' | 'suspended' | 'ready' | 'waiting' };
}

export function merchantJourney(m: PayMerchant): MerchantJourney {
  const tiles = merchantDocTiles(m).filter(t => t.required);
  const total = tiles.length;
  const uploaded = tiles.filter(t => t.state !== 'missing').length;
  const missing = m.missingAcceptedDocuments ?? tiles.filter(t => t.state !== 'accepted').map(t => t.type);
  const accepted = Math.max(0, total - missing.length);
  const rejected = tiles.filter(t => t.state === 'rejected').length;

  const uploadDone = uploaded === total;
  const reviewDone = missing.length === 0;

  const upload = { state: (uploadDone ? 'done' : 'current') as StepState, uploaded, total };
  const review = {
    state: (reviewDone ? 'done' : rejected ? 'bad' : uploadDone ? 'current' : 'todo') as StepState,
    accepted, total, rejected,
  };

  let activation: MerchantJourney['activation'];
  if (m.status === 'active') activation = reviewDone ? { state: 'done', kind: 'active' } : { state: 'warn', kind: 'forced' };
  else if (m.status === 'restricted') activation = { state: 'warn', kind: 'restricted' };
  else if (m.status === 'suspended') activation = { state: 'bad', kind: 'suspended' };
  else activation = reviewDone ? { state: 'current', kind: 'ready' } : { state: 'todo', kind: 'waiting' };

  return { upload, review, activation };
}

// ===== Connected systems: activity, permission areas, merchants summary =====

/** "منذ 9 ساعات" / "9 hours ago"; '' when missing. */
export function lpRelative(value: string | null | undefined, lang: string, now = Date.now()): string {
  if (!value) return '';
  const t = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`);
  if (Number.isNaN(t)) return '';
  const diff = Math.round((t - now) / 1000);
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(lang === 'en' ? 'en' : 'ar', { numeric: 'auto' });
  if (abs < 60) return rtf.format(diff, 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return rtf.format(Math.round(diff / (86400 * 30)), 'month');
}

/** The newest use of any of the system's keys. */
export function clientLastUsed(c: PayClient | null | undefined): string | null {
  const times = (c?.secrets ?? []).map(s => s.lastUsedAtUtc).filter((t): t is string => !!t);
  if (!times.length) return null;
  return times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
}

/** Keys that still work (active, or old ones inside their 24 hours). */
export function usableSecrets(c: PayClient | null | undefined): PayClientSecret[] {
  return (c?.secrets ?? []).filter(s => { const st = secretState(s); return st === 'active' || st === 'expiring'; });
}

/** Never called the gateway with any key. */
export function neverConnected(c: PayClient | null | undefined): boolean {
  return !clientLastUsed(c);
}

/** Empty allowedScopes means every scope (contract §3.3). */
export function grantedScopes(c: PayClient | null | undefined): string[] {
  const s = c?.allowedScopes ?? [];
  return s.length ? s : [...CLIENT_SCOPES];
}

export interface ScopeArea {
  key: 'merchants' | 'payments' | 'refunds' | 'customers' | 'events' | 'reports' | 'webhooks';
  scopes: { scope: string; label: 'read' | 'write' | 'create' | 'run' | 'manage' }[];
}

export const SCOPE_AREAS: ScopeArea[] = [
  { key: 'merchants', scopes: [{ scope: 'merchants.read', label: 'read' }, { scope: 'merchants.write', label: 'write' }] },
  { key: 'payments', scopes: [{ scope: 'payments.read', label: 'read' }, { scope: 'payments.write', label: 'create' }] },
  { key: 'refunds', scopes: [{ scope: 'refunds.write', label: 'run' }] },
  { key: 'customers', scopes: [{ scope: 'customers.write', label: 'manage' }] },
  { key: 'events', scopes: [{ scope: 'events.read', label: 'read' }] },
  { key: 'reports', scopes: [{ scope: 'reports.read', label: 'read' }] },
  { key: 'webhooks', scopes: [{ scope: 'webhooks.write', label: 'manage' }] },
];

export interface ClientMerchantsSummary {
  total: number;
  active: number;
  pending: number;
  forced: number;
}

export function clientMerchantsSummary(clientId: string, merchants: PayMerchant[]): ClientMerchantsSummary {
  const mine = merchants.filter(m => m.clientKey === clientId);
  return {
    total: mine.length,
    active: mine.filter(m => m.status === 'active').length,
    pending: mine.filter(m => m.status === 'pending_review').length,
    forced: mine.filter(m => m.status === 'active' && (m.missingAcceptedDocuments?.length ?? 0) > 0).length,
  };
}

// =====================================================================================
// Contract v2 (07/12, TAS-3053): one page shape for lists (§6.3), merchants with pages
// (§4.1), payment intents (§7), refunds (§8) and events with redelivery (§9).
// =====================================================================================

/** §6.3 — `totalPages` is 0 when nothing matches; newest first, always. */
export interface LpPage<T> {
  items: T[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

/** The shared list filters (§6.3); each list adds its own on top. */
export interface LpListQuery {
  pageNumber: number;
  pageSize?: number;
  search?: string | null;
  /** System id or cli_… */
  client?: string | null;
  /** Merchant id or mer_… */
  merchant?: string | null;
  /** yyyy-MM-dd Riyadh days, both included. */
  from?: string | null;
  to?: string | null;
  /** One or more values, sent comma-separated. */
  status?: readonly string[] | null;
}

export const LP_PAGE_SIZE = 20;
export const LP_SEARCH_MAX = 100;

/**
 * A page from the relay, whatever wraps it. An array (the v1 shape — the server ignored
 * pageNumber) becomes one page holding everything, so a list keeps working against an older API.
 */
export function unwrapPage<T>(res: unknown, query?: Pick<LpListQuery, 'pageNumber' | 'pageSize'>): LpPage<T> & { legacy: boolean } {
  const data = unwrapData<unknown>(res);
  if (Array.isArray(data)) {
    return {
      items: data as T[], pageNumber: 1, pageSize: data.length, totalCount: data.length,
      totalPages: data.length ? 1 : 0, hasNextPage: false, hasPreviousPage: false, legacy: true,
    };
  }
  const p = (data ?? {}) as Partial<LpPage<T>>;
  const items = Array.isArray(p.items) ? p.items : [];
  const pageSize = p.pageSize ?? query?.pageSize ?? LP_PAGE_SIZE;
  const totalCount = p.totalCount ?? items.length;
  const totalPages = p.totalPages ?? (totalCount ? Math.ceil(totalCount / Math.max(1, pageSize)) : 0);
  const pageNumber = p.pageNumber ?? query?.pageNumber ?? 1;
  return {
    items, pageNumber, pageSize, totalCount, totalPages,
    hasNextPage: p.hasNextPage ?? pageNumber < totalPages,
    hasPreviousPage: p.hasPreviousPage ?? pageNumber > 1,
    legacy: false,
  };
}

/** The text a list may send as `search` (§6.3: 100 characters at most). */
export function lpSearchParam(v: string | null | undefined): string {
  return (v ?? '').trim().slice(0, LP_SEARCH_MAX);
}

/** The server's own words for a 400 filter error — it names the field (shown under our sentence). */
export function lpServerMessage(err: unknown): string {
  const body = (err as HttpErrorResponse)?.error;
  const m = body && typeof body === 'object' && !(body instanceof Blob) ? (body as any).message : '';
  return typeof m === 'string' ? m.trim() : '';
}

// ----- Payment intents (§7) -----

export const INTENT_STATUSES = ['requires_payment', 'processing', 'requires_capture', 'succeeded', 'failed', 'canceled', 'expired'] as const;
export type IntentStatus = typeof INTENT_STATUSES[number];
export const INTENT_CHANNELS = ['online', 'pos', 'link'] as const;
export type IntentChannel = typeof INTENT_CHANNELS[number];
export const INTENT_FAILURE_CODES = [
  'card_declined', 'insufficient_funds', 'expired_card', 'authentication_failed', 'suspected_fraud', 'processing_error',
] as const;

export interface PayIntent {
  id: string;
  publicId: string;
  clientKey?: string | null;
  clientName?: string | null;
  merchantKey?: string | null;
  merchantPublicId?: string | null;
  merchantName?: string | null;
  /** Halalas. */
  amount: number;
  amountReceived?: number | null;
  amountRefunded?: number | null;
  amountRefundReserved?: number | null;
  currency?: string | null;
  merchantReference?: string | null;
  channel?: IntentChannel | string | null;
  status: IntentStatus | string;
  failureCode?: string | null;
  paymentMethodType?: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
  wallet?: string | null;
  fee?: number | null;
  net?: number | null;
  expiresAtUtc?: string | null;
  paidAtUtc?: string | null;
  canceledAtUtc?: string | null;
  createdAtUtc?: string | null;
}

export type AttemptStatus = 'open' | 'succeeded' | 'failed' | 'abandoned';

export interface PayAttempt {
  id: string;
  merchantTransactionId?: string | null;
  method?: string | null;
  status: AttemptStatus | string;
  checkoutId?: string | null;
  /** HyperPay's own result — the first thing support asks for. */
  resultCode?: string | null;
  resultDescription?: string | null;
  gatewayTransactionId?: string | null;
  amountPaid?: number | null;
  /** Money taken on an intent that couldn't accept it: pending / refunded / failed / manual. */
  lateRefundStatus?: string | null;
  lateRefundAttempts?: number | null;
  lateRefundAttemptedAtUtc?: string | null;
  createdAtUtc?: string | null;
  completedAtUtc?: string | null;
}

export interface PayLedgerEntry {
  groupId: string;
  account: string;
  /** Halalas; each groupId sums to zero. */
  amount: number;
  sourceType?: string | null;
  sourceId?: string | null;
  createdAtUtc?: string | null;
}

export interface PayIntentDetail {
  intent: PayIntent;
  description?: string | null;
  returnUrl?: string | null;
  paymentMethods?: string[] | null;
  authorizationCode?: string | null;
  gatewayTransactionId?: string | null;
  /** Halalas still refundable now. */
  refundable?: number | null;
  attempts?: PayAttempt[] | null;
  ledger?: PayLedgerEntry[] | null;
  refunds?: PayRefund[] | null;
  events?: PayEvent[] | null;
}

// ----- Refunds (§8) -----

export const REFUND_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type RefundStatus = typeof REFUND_STATUSES[number];
export const REFUND_REASONS = ['requested_by_customer', 'duplicate', 'fraudulent', 'other'] as const;

export interface PayRefund {
  id: string;
  publicId: string;
  clientKey?: string | null;
  clientName?: string | null;
  merchantKey?: string | null;
  merchantPublicId?: string | null;
  merchantName?: string | null;
  paymentIntentPublicId?: string | null;
  amount: number;
  currency?: string | null;
  status: RefundStatus | string;
  reason?: string | null;
  description?: string | null;
  merchantReference?: string | null;
  failureCode?: string | null;
  gatewayTransactionId?: string | null;
  gatewayResultCode?: string | null;
  createdAtUtc?: string | null;
  completedAtUtc?: string | null;
}

// ----- Events (§9) -----

export const DELIVERY_STATUSES = ['pending', 'delivered', 'dead_lettered'] as const;
export type DeliveryStatus = typeof DELIVERY_STATUSES[number];

export interface PayEvent {
  id: string;
  publicId: string;
  clientKey?: string | null;
  clientName?: string | null;
  merchantPublicId?: string | null;
  type: string;
  objectId?: string | null;
  deliveryStatus: DeliveryStatus | string;
  attempts?: number | null;
  nextAttemptAtUtc?: string | null;
  deliveredAtUtc?: string | null;
  lastError?: string | null;
  /** The system has a working webhook URL registered before the event. */
  deliverable?: boolean | null;
  /** «إعادة الإرسال» shows only when true (§9.1). */
  canRedeliver?: boolean | null;
  createdAtUtc?: string | null;
}

/**
 * BUG-4162: what an event's delivery pill shows. A `pending` event the API marks
 * `deliverable: false` (no active system / webhook URL / secret, or the URL came after the event)
 * will never be sent, and the daily reconciliation doesn't count it as pending — so it shows as
 * «لن يُرسل» (grey) instead of «جارٍ الإرسال». Only an explicit `false` counts: an older API that
 * doesn't send the field keeps the event as it was.
 */
export const EVENT_DISPLAY_STATUSES = [...DELIVERY_STATUSES, 'undeliverable'] as const;

/**
 * TAS-3599 (backend BUG-4206): the events list's delivery filter chips, sent comma-separated as
 * `deliveryStatus`. The API now splits `pending` (will really be sent) from `undeliverable`
 * (pending, but no webhook endpoint will ever take it). `DELIVERY_STATUSES` stays the field's own values.
 */
export const EVENT_FILTER_STATUSES = ['pending', 'undeliverable', 'delivered', 'dead_lettered'] as const;

export function lpEventStatus(e: Pick<PayEvent, 'deliveryStatus' | 'deliverable'> | null | undefined): string {
  if (!e) return '';
  return e.deliveryStatus === 'pending' && e.deliverable === false ? 'undeliverable' : e.deliveryStatus;
}

/** The event really waits in the delivery queue, so its «المحاولة التالية» means something (BUG-4162). */
export function lpEventQueued(e: Pick<PayEvent, 'deliveryStatus' | 'deliverable'> | null | undefined): boolean {
  return lpEventStatus(e) === 'pending';
}

export interface PayEventDetail {
  event: PayEvent;
  /** The body exactly as the system receives it. */
  payload?: unknown;
}

// ----- Display rules for the v2 lists -----

/** Pill tone for any v2 status value. */
export function lpTone(status: string | null | undefined): '' | 'is-ok' | 'is-warn' | 'is-bad' | 'is-info' {
  switch (status) {
    case 'succeeded': case 'delivered': case 'refunded': return 'is-ok';
    case 'requires_payment': case 'processing': case 'requires_capture': case 'pending': case 'open': return 'is-warn';
    case 'failed': case 'dead_lettered': case 'manual': return 'is-bad';
    case 'canceled': case 'expired': case 'abandoned': case 'undeliverable': return '';
    default: return 'is-info';
  }
}

/** i18n key of a known value, or null to show it raw (a value the frontend doesn't know yet). */
export function lpValueKey(group: string, value: string | null | undefined, known: readonly string[]): string | null {
  return value && known.includes(value) ? `d3.lfeenPayments.${group}.${value}` : null;
}

/** Payment-method values the API sends (intent.paymentMethodType / wallet, attempt.method, paymentMethods[]) → name key. */
const METHOD_NAMES: Record<string, string> = {
  card: 'card', credit_card: 'card', creditcard: 'card', debit_card: 'card',
  mada: 'mada', apple_pay: 'applePay', applepay: 'applePay', stc_pay: 'stcPay', stcpay: 'stcPay',
};

/** i18n key of a payment method ("apple_pay" → d3.lfeenPayments.methodName.applePay), or null to show it raw. */
export function lpMethodKey(value: string | null | undefined): string | null {
  const k = value ? METHOD_NAMES[value.trim().toLowerCase().replace(/[\s-]+/g, '_')] : undefined;
  return k ? `d3.lfeenPayments.methodName.${k}` : null;
}

/** The translated name of a payment method; an unknown value shows as sent, a missing one as "—". */
export function lpMethodName(value: string | null | undefined, t: (key: string) => string): string {
  if (!value) return '—';
  const k = lpMethodKey(value);
  return k ? t(k) : value;
}

/** The offered methods as one line, joined with the Arabic comma in Arabic. */
export function lpMethodList(values: readonly (string | null | undefined)[] | null | undefined, t: (key: string) => string, lang: string): string {
  return (values ?? []).filter(Boolean).map(v => lpMethodName(v, t)).join(lang === 'en' ? ', ' : '، ');
}

/** "VISA •• 0010", the wallet's name, or the method type's name. */
export function lpIntentMethod(p: PayIntent | null | undefined, t: (key: string) => string): string {
  if (!p) return '—';
  if (p.wallet) return lpMethodName(p.wallet, t);
  if (p.cardBrand || p.cardLast4) return [p.cardBrand, p.cardLast4 ? `•• ${p.cardLast4}` : ''].filter(Boolean).join(' ');
  return lpMethodName(p.paymentMethodType, t);
}

/** Sum of each ledger group — they must all be zero; the ids of those that aren't. */
export function unbalancedGroups(entries: readonly PayLedgerEntry[] | null | undefined): string[] {
  const sums = new Map<string, number>();
  (entries ?? []).forEach(e => sums.set(e.groupId, (sums.get(e.groupId) ?? 0) + (Number(e.amount) || 0)));
  return [...sums].filter(([, s]) => s !== 0).map(([g]) => g);
}

/** Ledger entries grouped by groupId, in the order they first appear. */
export function ledgerGroups(entries: readonly PayLedgerEntry[] | null | undefined): { groupId: string; entries: PayLedgerEntry[]; sum: number }[] {
  const groups = new Map<string, PayLedgerEntry[]>();
  (entries ?? []).forEach(e => {
    const list = groups.get(e.groupId) ?? [];
    list.push(e);
    groups.set(e.groupId, list);
  });
  return [...groups].map(([groupId, list]) => ({ groupId, entries: list, sum: list.reduce((s, e) => s + (Number(e.amount) || 0), 0) }));
}

/** A payload as indented JSON for the event viewer. */
export function prettyJson(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') {
    try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return v; }
  }
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}
