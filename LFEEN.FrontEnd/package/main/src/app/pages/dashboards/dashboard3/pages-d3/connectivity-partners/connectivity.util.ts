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
import { translatePlural } from 'src/app/pipes/app-plural.pipe';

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

const EVIDENCE_KEY = 'd3.connect.certification.evidence';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Task and event ids are GUIDs: the first 8 characters fit the line. A room's id (ROOM-1) is shown whole. */
function shortEvidenceId(id: string): string {
  return GUID.test(id) ? `${id.slice(0, 8)}…` : id;
}

/**
 * The line under a step. Manual steps say nothing the "Manual" badge doesn't.
 * Built from the structured fields (evidenceKind…); an API build without them falls back to
 * reading the English `evidence` text. Null = no line.
 */
export function certStepEvidence(translate: TranslateService, step: CertificationStep): string | null {
  if (!step.automatic) return null;
  return structuredEvidence(translate, step) ?? textEvidence(translate, step.evidence);
}

/** The whole task/event id when the line shows it cut short — for its tooltip. */
export function certStepEvidenceFullId(step: CertificationStep): string | null {
  const id = step.evidenceKind
    ? step.evidenceId?.trim()
    : /^(?:task|event)\s+([^\s:,]+)/i.exec(step.evidence?.trim() ?? '')?.[1];
  return id && GUID.test(id) ? id : null;
}

/** Null when the kind is missing or unknown, or lacks what its line needs. */
function structuredEvidence(translate: TranslateService, step: CertificationStep): string | null {
  const t = (key: string, params?: object): string => translate.instant(`${EVIDENCE_KEY}.${key}`, params);
  const lang = translate.currentLang || translate.defaultLang || 'ar';
  const rawId = step.evidenceId?.trim();
  const id = rawId ? shortEvidenceId(rawId) : null;
  const date = formatRiyadhDate(step.evidenceAtUtc ?? null, lang, true);
  const nights = typeof step.evidenceNights === 'number'
    ? translatePlural(translate, `${EVIDENCE_KEY}.nights`, step.evidenceNights)
    : null;
  const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');

  switch (step.evidenceKind) {
    case 'used': return date ? t('used', { date }) : null;
    case 'room': return id ? line(t('room', { id }), date) : null;
    case 'task': return id ? line(t('task', { id }), nights) : null;
    case 'event': return id ? line(t('event', { id }), date) : null;
    case 'noWebhook': return t('noWebhook');
    default: return null;
  }
}

/**
 * An older API's `evidence` text (PartnerCertification.cs): "used 2026-12-08 09:30 UTC", "task {id}",
 * "task {id}: 365 nights", "event {id}, {date}", "room {id}, {date}", "no webhook registered…".
 * An unknown format is shown on the English screen only.
 */
function textEvidence(translate: TranslateService, raw: string | null): string | null {
  const evidence = raw?.trim();
  if (!evidence) return null;
  const parsed: CertificationStep = { key: '', title: '', automatic: true, passed: true, optional: false, evidence };

  let m: RegExpExecArray | null;
  if ((m = /^used\s+(.+)$/i.exec(evidence))) {
    const at = textEvidenceDate(m[1]);
    return (at && structuredEvidence(translate, { ...parsed, evidenceKind: 'used', evidenceAtUtc: at }))
      || translate.instant(`${EVIDENCE_KEY}.used`, { date: m[1] });
  }
  if ((m = /^task\s+([^\s:]+)(?::\s*(\d+)\s+nights?)?$/i.exec(evidence))) {
    return structuredEvidence(translate, {
      ...parsed, evidenceKind: 'task', evidenceId: m[1], evidenceNights: m[2] ? Number(m[2]) : null,
    });
  }
  if ((m = /^(event|room)\s+(.+?)(?:,\s*(.+))?$/i.exec(evidence))) {
    return structuredEvidence(translate, {
      ...parsed, evidenceKind: m[1].toLowerCase(), evidenceId: m[2], evidenceAtUtc: m[3] ? textEvidenceDate(m[3]) : null,
    });
  }
  if (/^no webhook registered/i.test(evidence)) return translate.instant(`${EVIDENCE_KEY}.noWebhook`);

  return translate.currentLang === 'en' ? evidence : null;
}

/** "2026-12-08 09:30 UTC" (the core's Date()) → ISO UTC; null when it isn't that shape. */
function textEvidenceDate(text: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?\s*(?:UTC|Z)?$/i.exec(text.trim());
  return m ? `${m[1]}T${m[2]}:00Z` : null;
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
