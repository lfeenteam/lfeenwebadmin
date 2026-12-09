import { TranslateService } from '@ngx-translate/core';
import { transportErrorMessage } from '../../utils/transport-error.util';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { DemoApiError, formatRiyadhDate, readDemoError } from '../demo-accounts/demo-accounts.util';
import {
  CONNECT_PERMISSIONS,
  CertificationReport,
  CertificationStep,
  ConnectivityPartner,
} from '../../interfaces/connectivity.model';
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

// PARTNER_INVALID carries its reason in an English message written for developers: the known
// ones get our own text (normalised: lower case, no trailing dot).
const PARTNER_INVALID_REASONS: Record<string, string> = {
  'code never changes': 'codeLocked',
  'encryption is not available': 'encryptionOff',
};

function partnerInvalidMessage(e: DemoApiError, translate: TranslateService): string {
  const reason = (e.message ?? '').trim().toLowerCase().replace(/\.+$/, '');
  const key = PARTNER_INVALID_REASONS[reason];
  if (key) return translate.instant(`d3.connect.errors.invalid.${key}`);
  // An unknown reason stays readable for the English screen only.
  if (translate.currentLang === 'en' && e.message) return e.message;
  return translate.instant('d3.connect.errors.PARTNER_INVALID');
}

/**
 * Our own text per code; PARTNER_INVALID per known reason. Any unknown code falls back to the
 * server message.
 */
export function connectErrorMessage(e: DemoApiError, translate: TranslateService): string {
  if (e.code === 'PARTNER_INVALID') return partnerInvalidMessage(e, translate);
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

// ── Certification ───────────────────────────────────────────────────────

/** A step's own name: our translation, else the server's title, else its key. */
export function certStepTitle(translate: TranslateService, step: Pick<CertificationStep, 'key' | 'title'>): string {
  return labelOr(translate, `d3.connect.certification.stepTitles.${step.key}`, step.title || step.key);
}

/** The steps a Live/Certified status waits for: required automatic steps that haven't passed. */
export function missingCertSteps(report: CertificationReport | null | undefined): CertificationStep[] {
  return (report?.steps ?? []).filter(s => s.automatic && !s.optional && !s.passed);
}

/**
 * The line under a step, from the server's evidence (English, written for developers).
 * Manual steps say nothing the "Manual" badge doesn't; known formats get our own text;
 * an unknown one is shown on the English screen only. Null = no line.
 */
export function certStepEvidence(translate: TranslateService, step: CertificationStep): string | null {
  const evidence = step.evidence?.trim();
  if (!evidence || !step.automatic) return null;
  const t = (key: string, params?: object) => translate.instant(`d3.connect.certification.evidence.${key}`, params);

  let m: RegExpExecArray | null;
  if ((m = /^used\s+(.+)$/i.exec(evidence))) return t('used', { date: m[1] });
  if ((m = /^task\s+(\S+)$/i.exec(evidence))) return t('task', { id: m[1] });
  if ((m = /^event\s+(\S+)$/i.exec(evidence))) return t('event', { id: m[1] });
  if (/^no webhook registered/i.test(evidence)) return t('noWebhook');

  return translate.currentLang === 'en' ? evidence : null;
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
