// TAS-2552: platform actions (warning / suspension / ban) on a merchant account or a client.
// Both targets share one Sanction shape; only the client adds a bookings choice,
// only the merchant adds the payouts hold.

export type SanctionLevel = 'Warning' | 'Suspension' | 'Ban';
export type SanctionStatus = 'Active' | 'Expired' | 'Lifted' | 'Warning';
/** Only a running suspension or ban — a warning never shows here. */
export type SanctionKey = 'Suspension' | 'Ban' | null;
export type BookingsAction = 'Keep' | 'Cancel';
export type LiftReasonCode = 'Admin' | 'Replaced' | 'SuspensionEnded';
export type SanctionTargetType = 'Merchant' | 'Client';

export const SANCTION_LEVELS: readonly SanctionLevel[] = ['Warning', 'Suspension', 'Ban'];

/** Same limits as the backend. */
export const SANCTION_REASON_MAX_LENGTH = 1000;
export const SANCTION_MAX_DAYS = 365;
export const SANCTION_SEARCH_MAX_LENGTH = 100;

export interface Sanction {
  id: number;
  targetType: SanctionTargetType;
  accountId: string | null;
  userId: string | null;
  level: SanctionLevel;
  reason: string;
  startsAtUtc: string;
  /** Suspension only. */
  endsAtUtc: string | null;
  status: SanctionStatus;
  bookingsAction: BookingsAction;
  cancelledBookingsCount: number;
  createdByAdminName: string | null;
  createdByAdminId?: string | null;
  createdAtUtc: string;
  liftedAtUtc: string | null;
  /** Null when lifted automatically. */
  liftedByAdminName: string | null;
  liftReason: string | null;
  /** Null while not lifted. */
  liftReasonCode?: LiftReasonCode | null;
  liftedAutomatically: boolean;
  /** Merchant only. */
  payoutsReleasedAtUtc?: string | null;
  payoutsReleasedByAdminName?: string | null;
  /** Filled in the global logs only: name, and reference code (merchant) or phone (client). */
  targetName?: string | null;
  targetReferenceCode?: string | null;
}

export interface SanctionPage {
  items: Sanction[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

// ── Merchant ─────────────────────────────────────────────────────────────

export interface MerchantSanctionPreview {
  accountId: string;
  level: SanctionLevel;
  bookingsToCancel: number;
  refundTotal: number;
  currencyCode: string;
  staysInProgress: number;
  payoutsWillBeHeld: boolean;
  payoutsAlreadyOnHold: boolean;
  currentSanction: Sanction | null;
}

export interface MerchantSanctionState {
  accountId: string;
  sanctionKey: SanctionKey;
  sanctionEndsAtUtc: string | null;
  payoutsOnHold: boolean;
  payoutsOnHoldSinceUtc: string | null;
  canReleasePayouts: boolean;
  /** Newest first, all of it (no paging). */
  history: Sanction[];
}

// ── Client ───────────────────────────────────────────────────────────────

export interface ClientSanctionPreview {
  userId: string;
  level: SanctionLevel;
  /** Cancelled only if the admin picks Cancel. */
  upcomingBookings: number;
  upcomingRefundTotal: number;
  currencyCode: string;
  /** Never cancelled. */
  staysInProgress: number;
  alsoHostMember: boolean;
  currentSanction: Sanction | null;
}

export interface ClientSanctionState {
  userId: string;
  sanctionKey: SanctionKey;
  sanctionEndsAtUtc: string | null;
  history: Sanction[];
}

// ── Shared request / response ────────────────────────────────────────────

export interface CreateSanctionRequest {
  level: SanctionLevel;
  reason: string;
  /** Suspension only. */
  endsAtUtc?: string;
  /** Client suspension / ban only; never with a warning. */
  bookingsAction?: BookingsAction;
}

export interface SanctionCreated {
  sanction: Sanction;
  replacedSanctionId: number | null;
}

/** What the dialogs and the panel need, whichever the target. */
export interface SanctionPreview {
  level: SanctionLevel;
  bookingsCount: number;
  refundTotal: number;
  currencyCode: string;
  staysInProgress: number;
  /** Merchant only. */
  payoutsWillBeHeld: boolean;
  payoutsAlreadyOnHold: boolean;
  /** Client only. */
  alsoHostMember: boolean;
  currentSanction: Sanction | null;
}

export interface SanctionState {
  sanctionKey: SanctionKey;
  sanctionEndsAtUtc: string | null;
  /** Merchant only — always false / null for a client. */
  payoutsOnHold: boolean;
  payoutsOnHoldSinceUtc: string | null;
  canReleasePayouts: boolean;
  history: Sanction[];
}

export type SanctionTarget =
  | {
      type: 'Merchant'; id: string; name: string; isDemo?: boolean;
      /** BUG-4103: the account's phone / email — used only to find its demo account when the action is refused. */
      contacts?: (string | null | undefined)[];
      /** The account is disabled by the admins (an expired / stopped demo). */
      isDisabled?: boolean;
    }
  | { type: 'Client'; id: string; name: string; phone?: string | null; isDemo?: boolean };

// ── Display helpers ──────────────────────────────────────────────────────

export function levelKey(level: SanctionLevel): string {
  return `d3.sanctions.level.${level}`;
}

export function statusKey(status: SanctionStatus): string {
  return `d3.sanctions.status.${status}`;
}

export function levelTone(level: SanctionLevel): 'amber' | 'orange' | 'red' {
  return level === 'Warning' ? 'amber' : level === 'Suspension' ? 'orange' : 'red';
}

export function statusTone(status: SanctionStatus): 'red' | 'grey' | 'green' | 'amber' {
  switch (status) {
    case 'Active':  return 'red';
    case 'Warning': return 'amber';
    case 'Lifted':  return 'green';
    default:        return 'grey';
  }
}

/** A suspension or ban that is running now — the only kind that can be lifted. */
export function isLiftable(s: Sanction): boolean {
  return s.status === 'Active' && s.level !== 'Warning';
}

/** The running suspension / ban the status card's "lift" button acts on. */
export function activeSanctionOf(history: readonly Sanction[] | null | undefined): Sanction | null {
  return (history ?? []).find(isLiftable) ?? null;
}

/**
 * The lift line's kind. liftReasonCode is authoritative; rows from before it existed fall
 * back on the two fixed English texts the backend used to send.
 */
export function liftKindOf(s: Sanction): LiftReasonCode | null {
  if (s.status !== 'Lifted' && !s.liftedAtUtc) return null;
  if (s.liftReasonCode) return s.liftReasonCode;
  const text = (s.liftReason ?? '').trim().toLowerCase();
  if (text === 'replaced by a newer action') return 'Replaced';
  if (text === 'suspension period ended' || s.liftedAutomatically) return 'SuspensionEnded';
  return 'Admin';
}

// ── Riyadh time (UTC+3, no DST) ──────────────────────────────────────────

export const RIYADH_TZ = 'Asia/Riyadh';
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

/** "2026-12-06T20:25" typed in Riyadh time → "2026-12-06T17:25:00.000Z". Null when not a valid value. */
export function riyadhLocalToUtcIso(local: string | null | undefined): string | null {
  if (!local) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - RIYADH_OFFSET_MS;
  const d = new Date(ms);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/** A UTC instant as a datetime-local value in Riyadh time ("2026-12-06T20:25"). */
export function utcToRiyadhLocal(date: Date): string {
  const r = new Date(date.getTime() + RIYADH_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${r.getUTCFullYear()}-${pad(r.getUTCMonth() + 1)}-${pad(r.getUTCDate())}T${pad(r.getUTCHours())}:${pad(r.getUTCMinutes())}`;
}

/** The API sends UTC; a value without an offset would otherwise be read as local time. */
export function parseUtc(value: string | null | undefined): Date | null {
  if (!value) return null;
  const v = /(Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Days left until `end`, rounded to the nearest whole day (at least 1 while it hasn't passed),
 * or 0 when it has. Rounding (not ceil) keeps a fresh "1 day" suspension that overshoots by a
 * few minutes at "1 day left" instead of "2 days" (BUG-4101).
 */
export function daysLeft(end: string | null | undefined, now = Date.now()): number {
  const d = parseUtc(end);
  if (!d) return 0;
  const diff = d.getTime() - now;
  return diff <= 0 ? 0 : Math.max(1, Math.round(diff / 86_400_000));
}
