import { TranslateService } from '@ngx-translate/core';
import { transportErrorMessage } from '../../utils/transport-error.util';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { DemoApiError, formatRiyadhDate, readDemoError } from '../demo-accounts/demo-accounts.util';
import { CONNECT_PERMISSIONS, ConnectivityPartner } from '../../interfaces/connectivity.model';
import { hasPermission } from 'src/app/guards/page-access';

// Same gateway error shape as demo accounts: { success: false, message, errorCode, errors? }.
export type ConnectApiError = DemoApiError & { data: unknown };

export function readConnectError(err: unknown): ConnectApiError {
  const body = (err as { error?: unknown })?.error;
  const data = body && typeof body === 'object' ? (body as { data?: unknown }).data ?? null : null;
  return { ...readDemoError(err), data };
}

// Codes with their own text under d3.connect.errors.* — the server message is English (ops screen).
const KNOWN_CODES = new Set([
  'PARTNER_NOT_FOUND',
  'PARTNER_MAPPING_NOT_FOUND',
  'PARTNER_MODE_INVALID',
  'PARTNER_CODE_TAKEN',
  'PARTNER_NOT_CERTIFIED',
  'PARTNER_SANDBOX_ONLY',
  'PARTNER_API_OFF',
  'PARTNER_MAPPING_NOT_ACTIVE',
  'PARTNER_SHADOW_TOO_SHORT',
  'PARTNER_UNIT_PRICING_MISSING',
  'PARTNER_NOT_READY_FOR_LIVE',
  'CHANNEL_CONNECTION_KIND_INVALID',
  'CHANNEL_CONNECTION_STATUS_INVALID',
  'CHANNEL_CONNECTION_LIVE_CONFIRM_REQUIRED',
  'CHANNEL_CONNECTION_NOT_FOUND',
  'CHANNEL_ISSUE_ALREADY_CLOSED',
  'CHANNEL_ISSUE_NOT_FOUND',
]);

/**
 * Our own text per code. PARTNER_INVALID carries its reason in the (English) message,
 * so that message is shown as is; any unknown code falls back to the server message.
 */
export function connectErrorMessage(e: DemoApiError, translate: TranslateService): string {
  if (e.code && KNOWN_CODES.has(e.code)) return translate.instant(`d3.connect.errors.${e.code}`);
  if (e.status === 403) return translate.instant('d3.connect.errors.forbidden');
  const transport = transportErrorMessage(
    { status: e.status, error: { message: e.message, errorCode: e.code } },
    translate
  );
  if (transport) return transport;
  if (e.fieldErrors.length) return e.fieldErrors.map(f => f.message).join(' - ');
  if ((!e.code && (e.status === 0 || e.status >= 500)) || e.code === 'INTERNAL_ERROR') {
    return translate.instant('d3.connect.errors.unexpected');
  }
  return e.message || translate.instant('d3.connect.errors.unexpected');
}

export function canManageConnect(permissions: string[] | null | undefined): boolean {
  return hasPermission(permissions, CONNECT_PERMISSIONS.manage);
}

/** A translation, or the raw value when the key has none (an enum value the API added later). */
export function labelOr(translate: TranslateService, key: string, fallback: string): string {
  const label = translate.instant(key);
  return label === key ? fallback : label;
}

export function connectDate(value: string | null | undefined, lang: string, withTime = true): string {
  return formatRiyadhDate(value ?? null, lang, withTime) ?? '—';
}

export function connectNumber(value: number | null | undefined, lang: string): string {
  return typeof value === 'number' ? formatLocalizedNumber(value, lang) : '—';
}

/** "+4.2%" / "−11%" — always LTR. */
export function percent(value: number | null | undefined): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

/** Arabic name first in Arabic, the English name otherwise. */
export function partnerName(p: Pick<ConnectivityPartner, 'name' | 'nameAr'>, lang: string): string {
  return (lang === 'en' ? p.name || p.nameAr : p.nameAr || p.name) || '—';
}

/** Latest lastUsedAtUtc of all the partner's keys. */
export function lastCredentialUse(p: ConnectivityPartner): string | null {
  return (p.credentials ?? [])
    .map(c => c.lastUsedAtUtc)
    .filter((v): v is string => !!v)
    .sort()
    .pop() ?? null;
}
