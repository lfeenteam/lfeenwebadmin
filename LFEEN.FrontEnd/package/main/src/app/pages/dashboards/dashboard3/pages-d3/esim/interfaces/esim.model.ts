export type EsimScope = 'Local' | 'Regional' | 'Global';
/**
 * Use for the status badge; rawStatus is for support/debugging only.
 * Cancelled = the provider cancelled a SIM that was never activated — not the same as Expired.
 */
export type EsimStatusBucket = 'Active' | 'PendingActivation' | 'Suspended' | 'Expired' | 'Cancelled';

/** Expired / cancelled SIMs are out of service: no suspend, unsuspend or revoke. */
export function esimIsClosed(bucket: EsimStatusBucket | null | undefined): boolean {
  return bucket === 'Expired' || bucket === 'Cancelled';
}
export type EsimStateAction = 'suspend' | 'unsuspend' | 'revoke';

/** The SIM's provider (core EsimProvider), e.g. 'Esimerge' / 'EsimAccess'. */
export type EsimProvider = 'Esimerge' | 'EsimAccess' | (string & {});

/**
 * BUG-4532: false = the SIM's provider can't suspend / unsuspend / revoke (eSIMerge) — the API answers
 * 422 ESIM_ACTION_NOT_SUPPORTED, so the actions are hidden. Missing (an API that doesn't send the flag
 * yet) keeps the actions, as before.
 */
export function esimSupportsStateActions(sim: { supportsStateActions?: boolean | null } | null | undefined): boolean {
  return sim?.supportsStateActions !== false;
}

/** GET /api/esim/summary — the 4 KPI cards. */
export interface EsimSummary {
  totalEsims: number;
  newEsimsThisMonth: number;
  /** Active + Suspended (a suspended SIM is still in service). */
  activeEsims: number;
  /** activeEsims / totalEsims * 100, already rounded to 1 decimal. */
  activePercentage: number;
  totalUsers: number;
  newUsersThisMonth: number;
  totalSalesSar: number;
  /** Net sales this month minus last month, in SAR — can be negative. */
  salesDeltaVsLastMonthSar: number;
  /** SIMs per status over all SIMs (no filters) — same buckets as esim/esims' statusBucket. */
  statusCounts: EsimStatusCounts;
  /** SIMs flagged needsSupportAttention, over all SIMs (no filters). */
  needsSupportAttentionCount: number;
}

export interface EsimStatusCounts {
  active: number;
  pendingActivation: number;
  suspended: number;
  expired: number;
  cancelled: number;
}

/** One physical eSIM (not one order). Text fields come back localized per Accept-Language. */
export interface EsimListItem {
  esimId: string;
  orderId: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  destinationCode: string;
  destinationName: string;
  destinationType: EsimScope;
  destinationFlagUrl: string | null;
  networkType: string | null;
  /** Up to 3 carriers joined with " / ", e.g. "STC / Mobily". */
  operatorsSummary: string | null;
  /** The whole order's price — not split per eSIM when an order bundles several. */
  priceSar: number;
  packageName: string;
  totalVolumeBytes: number;
  totalVolumeText: string;
  totalDuration: number;
  durationUnit: string;
  dataPlanLabel: string;
  statusBucket: EsimStatusBucket;
  rawStatus: string;
  /** Never installed / activated — expiresAtUtc is then the activation deadline, not the plan's end. */
  neverActivated?: boolean;
  /** Flagged for support follow-up, e.g. the provider cancelled it while the order is still paid. */
  needsSupportAttention: boolean;
  provider?: EsimProvider | null;
  /** See esimSupportsStateActions. */
  supportsStateActions?: boolean | null;
  createdAtUtc: string;
  expiresAtUtc: string | null;
}

export interface EsimListResponse {
  items: EsimListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** Scope-tab counts: the other active filters applied, destinationType ignored. */
  globalCount: number;
  regionalCount: number;
  localCount: number;
}

export interface EsimListQuery {
  statusBucket?: EsimStatusBucket;
  destinationType?: EsimScope;
  destinationCode?: string;
  networkType?: string;
  search?: string;
  needsSupportAttention?: boolean;
  page: number;
  pageSize: number;
}

/**
 * The last step is `expires` (the plan's end) once the SIM was activated, and `installDeadline`
 * (the last day to install / activate it) while it never was.
 */
export type EsimTimelineKey = 'purchased' | 'installed' | 'activated' | 'expires' | 'installDeadline';

export interface EsimTimelineStep {
  key: EsimTimelineKey;
  /** null = not reached yet (only installed / activated). */
  atUtc: string | null;
}

/** GET /api/esim/esims/{esimId}. */
export interface EsimDetail {
  esimId: string;
  orderId: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  /** All eSIMs this user owns, across every order. */
  userTotalEsims: number;
  iccid: string | null;
  esimTranNo: string;
  destinationCode: string;
  destinationName: string;
  destinationType: EsimScope;
  networkType: string | null;
  operatorsSummary: string | null;
  priceSar: number;
  packageName: string;
  totalVolumeBytes: number;
  totalVolumeText: string;
  usedVolumeBytes: number;
  usedVolumeText: string;
  /** 0–100, pre-computed; null for unlimited plans (no total to measure against). */
  usedPercent: number | null;
  dataPlanLabel: string;
  totalDuration: number;
  durationUnit: string;
  statusBucket: EsimStatusBucket;
  rawStatus: string;
  neverActivated?: boolean;
  needsSupportAttention: boolean;
  provider?: EsimProvider | null;
  /** See esimSupportsStateActions. */
  supportsStateActions?: boolean | null;
  // ── The ORDER behind this SIM (zero / false for an orphan SIM with no order) ──
  /** The order's total — use this rather than priceSar. */
  totalSar: number;
  refundedSar: number;
  /** CheckoutCreated / Authorized / Paid / PartiallyRefunded / Refunded / Failed / Cancelled. */
  paymentStatus: string | null;
  /** Paid / PartiallyRefunded / Authorized with something left — drives the refund button. */
  isRefundable: boolean;
  /** The most the refund form may accept. */
  refundableRemainingSar: number;
  /** Always purchased, installed, activated, then expires or installDeadline — in that order. */
  timeline: EsimTimelineStep[];
  /**
   * Support actions taken on this SIM / its order (refund, suspend, revoke, SMS…), newest first.
   * Optional so an API that doesn't send it yet still renders.
   */
  adminActions?: EsimAdminAction[];
  createdAtUtc: string;
  installedAtUtc: string | null;
  activatedAtUtc: string | null;
  expiresAtUtc: string | null;
}

/** One row of EsimDetail.adminActions — an append-only audit entry written by the backend. */
export interface EsimAdminAction {
  actionType: string;
  reason: string | null;
  /** SAR, refunds only. */
  amount: number | null;
  adminUserId: string | null;
  adminName: string | null;
  createdAtUtc: string;
}

/** Known actionType values, normalised (see esimAdminActionKey). */
export type EsimAdminActionKey = 'refund' | 'suspend' | 'unsuspend' | 'revoke' | 'sms';

/**
 * Translation segment under d3.esim.adminLog.types.* for an actionType, or null when unknown.
 * Tolerant of casing and an "Admin" prefix ("Refund", "AdminRefund", "admin_refund").
 */
export function esimAdminActionKey(actionType: string | null | undefined): EsimAdminActionKey | null {
  const k = (actionType ?? '').toLowerCase().replace(/[^a-z]/g, '').replace(/^admin/, '');
  switch (k) {
    case 'refund': return 'refund';
    case 'suspend': return 'suspend';
    case 'unsuspend':
    case 'resume': return 'unsuspend';
    case 'revoke': return 'revoke';
    case 'sms':
    case 'sendsms': return 'sms';
    default: return null;
  }
}

/** Suspend and revoke need a reason (the backend answers 400 without one); unsuspend doesn't. */
export const ESIM_STATE_REASON_MAX_LENGTH = 200;

/**
 * POST /api/esim/esims/{esimId}/state — the thin live-provider shape. `id` is the esimId.
 * Re-fetch Detail / List afterwards rather than patching the UI from this.
 */
export interface EsimStateChangeResult {
  id: string;
  esimTranNo: string;
  iccid: string | null;
  esimStatus: string;
  smdpStatus: string;
  displayStatus: string;
  totalVolumeBytes: number;
  usedVolumeBytes: number;
  expiresAtUtc: string | null;
  topUpCount: number;
  needsSupportAttention: boolean;
}

/** Translation segment under d3.esim.status.* — also the badge's `status-*` class. */
export function esimStatusKey(bucket: EsimStatusBucket): string {
  switch (bucket) {
    case 'Active': return 'active';
    case 'PendingActivation': return 'pending';
    case 'Suspended': return 'suspended';
    case 'Cancelled': return 'cancelled';
    default: return 'expired';
  }
}

/**
 * The API sends only the localized label, and per the guide it's exactly "غير محدود" /
 * "Unlimited" for unlimited plans — matched here just to pick the pill's colour.
 */
export function esimIsUnlimited(dataPlanLabel: string | null | undefined): boolean {
  const label = (dataPlanLabel ?? '').trim().toLowerCase();
  return label === 'unlimited' || label === 'غير محدود' || label === 'غير محدودة';
}

/**
 * Translation key for totalDuration + durationUnit.
 * Arabic: 1 يوم واحد، 2 يومان، 3–10 أيام، 11+ يومًا. English only differs for 1 (day vs days).
 */
export function esimDurationKey(count: number, unit: string): string {
  const form = count === 1 ? 'One' : count === 2 ? 'Two' : count >= 3 && count <= 10 ? 'Few' : 'Many';
  switch ((unit ?? '').toUpperCase()) {
    case 'DAY': return `d3.esim.plan.days${form}`;
    case 'MONTH': return `d3.esim.plan.months${form}`;
    default: return 'd3.esim.plan.other';
  }
}

/**
 * POST /api/esim/orders/{orderId}/refund. orderId is not the esimId — one order can cover
 * several eSIMs. amount null = refund everything left (totalSar - refundedSar).
 */
export interface EsimRefundRequest {
  amount: number | null;
  reason: string;
}

export const ESIM_REFUND_REASON_MAX_LENGTH = 200;

/** The order after the refund. Re-fetch Detail / List afterwards rather than patching the UI from this. */
export interface EsimOrder {
  id: string;
  userId: string;
  kind: string;
  status: string;
  /** "Refunded" after a full refund, "PartiallyRefunded" after a partial one. */
  paymentStatus: string;
  paymentProvider: string | null;
  paymentMethod: string | null;
  paymentReference: string | null;
  gatewayPaymentId: string | null;
  slug: string;
  packageName: string;
  quantity: number;
  days: number;
  totalSar: number;
  refundedSar: number;
  costUsd: number;
  providerTransactionId: string | null;
  providerOrderNo: string | null;
  failureCode: string | null;
  failureReason: string | null;
  esimCount: number;
  createdAtUtc: string;
  paidAtUtc: string | null;
  fulfilledAtUtc: string | null;
}

/** Filter dialog selection; 'all' on a field means that field doesn't filter. */
export interface EsimFilters {
  status: EsimStatusBucket | 'all';
  /** A destinationCode, e.g. "SA". */
  destination: string;
  /** A network generation, e.g. "5G". */
  network: string;
  /** true = only SIMs flagged "needs follow-up". */
  needsAttention: boolean;
}

export const EMPTY_ESIM_FILTERS: EsimFilters = { status: 'all', destination: 'all', network: 'all', needsAttention: false };

/** Matched against the destination's best advertised network. */
export const ESIM_NETWORK_OPTIONS = ['5G', '4G', '3G'];

export interface EsimDestinationOption {
  code: string;
  name: string;
}
