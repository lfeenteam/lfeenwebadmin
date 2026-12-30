import { TranslateService } from '@ngx-translate/core';
import { parseApiUtc } from 'src/app/utils/date-format.util';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import {
  DEMO_CAMPAIGN_KINDS,
  DEMO_CAMPAIGN_PLATFORMS,
  DEMO_LEAD_LIMITS,
  DEMO_LEAD_STAGES,
  DemoCampaign,
  DemoCampaignKind,
  DemoCampaignPlatform,
  DemoLeadRejectReason,
  DemoLeadStage,
  SaveDemoCampaignRequest
} from '../../../interfaces/demo-lead.model';
import { DemoApiError, demoErrorMessage } from '../demo-accounts.util';

// ── Stage badge ─────────────────────────────────────────────────────────

/** CSS modifier of the stage badge (demo-leads.scss). An unknown key gets the neutral look. */
export function leadStageClass(stage: string | null | undefined): string {
  return DEMO_LEAD_STAGES.includes(stage as DemoLeadStage) ? `lead-stage-${stage}` : 'lead-stage-new';
}

/** Translation key of a stage; an unknown key falls back to the raw value at the call site. */
export function leadStageKey(stage: string | null | undefined): string | null {
  return DEMO_LEAD_STAGES.includes(stage as DemoLeadStage) ? `d3.demoLeads.stage.${stage}` : null;
}

// ── Reject ──────────────────────────────────────────────────────────────

export function rejectNoteRequired(reason: DemoLeadRejectReason | null): boolean {
  return reason === 'other';
}

/** A reason is picked, and «other» comes with a note. */
export function canSubmitReject(reason: DemoLeadRejectReason | null, note: string | null | undefined): boolean {
  if (!reason) return false;
  return !rejectNoteRequired(reason) || !!(note ?? '').trim();
}

// ── Campaigns ───────────────────────────────────────────────────────────

/** The relay may send either `active` or `isActive`; missing means active. */
export function campaignIsActive(c: Pick<DemoCampaign, 'active' | 'isActive'>): boolean {
  return (c.active ?? c.isActive ?? true) !== false;
}

/** Its end date has passed (its page still works; requests are still counted to it). */
export function campaignIsEnded(c: Pick<DemoCampaign, 'endsAt'>, now = Date.now()): boolean {
  const end = parseApiUtc(c.endsAt);
  return !!end && end.getTime() < now;
}

export type CampaignState = 'active' | 'stopped' | 'ended';

export function campaignState(c: Pick<DemoCampaign, 'active' | 'isActive' | 'endsAt'>, now = Date.now()): CampaignState {
  if (campaignIsEnded(c, now)) return 'ended';
  return campaignIsActive(c) ? 'active' : 'stopped';
}

/** 3–40 characters: a-z, 0-9 and «-». */
export function isValidCampaignCode(code: string): boolean {
  const re = new RegExp(`^[a-z0-9-]{${DEMO_LEAD_LIMITS.codeMin},${DEMO_LEAD_LIMITS.codeMax}}$`);
  return re.test(code);
}

export function isCampaignPlatform(v: string | null | undefined): v is DemoCampaignPlatform {
  return DEMO_CAMPAIGN_PLATFORMS.includes(v as DemoCampaignPlatform);
}

export function isCampaignKind(v: string | null | undefined): v is DemoCampaignKind {
  return DEMO_CAMPAIGN_KINDS.includes(v as DemoCampaignKind);
}

/** What the campaign form holds. Dates are yyyy-mm-dd (Riyadh days); numbers may still be text. */
export interface CampaignFormValue {
  name: string;
  platform: DemoCampaignPlatform | null;
  kind: DemoCampaignKind;
  autoCode: boolean;
  code: string;
  durationDays: number | string | null;
  invitationLanguage: '' | 'ar' | 'en';
  invitationSubject: string;
  invitationMessage: string;
  startsAt: string;
  endsAt: string;
  budget: number | string | null;
  note: string;
}

export function emptyCampaignForm(): CampaignFormValue {
  return {
    name: '',
    platform: null,
    kind: 'Merchant',
    autoCode: true,
    code: '',
    durationDays: null,
    invitationLanguage: '',
    invitationSubject: '',
    invitationMessage: '',
    startsAt: '',
    endsAt: '',
    budget: null,
    note: '',
  };
}

/** A whole number above 0, or null for empty / invalid. */
export function toPositiveInt(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** A number ≥ 0 (decimals allowed), or null for empty / invalid. */
export function toAmount(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function filled(v: number | string | null | undefined): boolean {
  return v !== null && v !== undefined && String(v).trim() !== '';
}

export interface CampaignFormErrors {
  name?: string;
  platform?: string;
  code?: string;
  durationDays?: string;
  budget?: string;
  dates?: string;
}

/** Translation keys of the form's errors; empty object = valid. */
export function validateCampaignForm(v: CampaignFormValue, isEdit: boolean): CampaignFormErrors {
  const e: CampaignFormErrors = {};
  if (!v.name.trim()) e.name = 'd3.demoLeads.campaigns.form.errors.nameRequired';
  if (!v.platform) e.platform = 'd3.demoLeads.campaigns.form.errors.platformRequired';
  if (!isEdit && !v.autoCode && !isValidCampaignCode(v.code.trim())) e.code = 'd3.demoLeads.campaigns.form.errors.code';
  if (filled(v.durationDays) && toPositiveInt(v.durationDays) === null) e.durationDays = 'd3.demoLeads.campaigns.form.errors.duration';
  if (filled(v.budget) && toAmount(v.budget) === null) e.budget = 'd3.demoLeads.campaigns.form.errors.budget';
  if (v.startsAt && v.endsAt && v.endsAt < v.startsAt) e.dates = 'd3.demoLeads.campaigns.form.errors.dates';
  return e;
}

/**
 * The create / update body. Create: only what was filled (the server fills the rest).
 * Update: texts are always sent ("" clears them, per the guide); a budget or dates that were
 * set and are now empty go as clearBudget / clearDates. The code is never sent on update.
 */
export function buildCampaignBody(v: CampaignFormValue, original?: DemoCampaign | null): SaveDemoCampaignRequest {
  const body: SaveDemoCampaignRequest = {
    name: v.name.trim(),
    platform: v.platform ?? undefined,
    kind: v.kind,
  };
  const days = toPositiveInt(v.durationDays);
  const budget = toAmount(v.budget);

  if (!original) {
    if (!v.autoCode && v.code.trim()) body.code = v.code.trim();
    if (days !== null) body.durationDays = days;
    if (v.invitationLanguage) body.invitationLanguage = v.invitationLanguage;
    if (v.invitationSubject.trim()) body.invitationSubject = v.invitationSubject.trim();
    if (v.invitationMessage.trim()) body.invitationMessage = v.invitationMessage.trim();
    if (budget !== null) body.budget = budget;
    if (v.startsAt) body.startsAt = v.startsAt;
    if (v.endsAt) body.endsAt = v.endsAt;
    if (v.note.trim()) body.note = v.note.trim();
    return body;
  }

  if (days !== null) body.durationDays = days;
  body.invitationLanguage = v.invitationLanguage;
  body.invitationSubject = v.invitationSubject.trim();
  body.invitationMessage = v.invitationMessage.trim();
  body.note = v.note.trim();

  if (budget !== null) body.budget = budget;
  else if (original.budget !== null && original.budget !== undefined) body.clearBudget = true;

  const hadDates = !!original.startsAt || !!original.endsAt;
  if (hadDates && (!v.startsAt || !v.endsAt) && (toRiyadhDay(original.startsAt) !== v.startsAt || toRiyadhDay(original.endsAt) !== v.endsAt)) {
    // One or both dates were emptied: clear, then send back the one that stays.
    body.clearDates = true;
  }
  if (v.startsAt) body.startsAt = v.startsAt;
  if (v.endsAt) body.endsAt = v.endsAt;
  return body;
}

/** The form's starting values for an existing campaign. */
export function campaignToForm(c: DemoCampaign): CampaignFormValue {
  const lang = (c.invitationLanguage ?? '').toLowerCase();
  return {
    name: c.name ?? '',
    platform: isCampaignPlatform(c.platform) ? c.platform : 'Other',
    kind: isCampaignKind(c.kind) ? c.kind : 'Merchant',
    autoCode: false,
    code: c.code ?? '',
    durationDays: c.durationDays ?? null,
    invitationLanguage: lang === 'ar' || lang === 'en' ? lang : '',
    invitationSubject: c.invitationSubject ?? '',
    invitationMessage: c.invitationMessage ?? '',
    startsAt: toRiyadhDay(c.startsAt),
    endsAt: toRiyadhDay(c.endsAt),
    budget: c.budget ?? null,
    note: c.note ?? '',
  };
}

// ── Dates and numbers ───────────────────────────────────────────────────

/** Preset periods of the date filters (requests list and results). */
export type DemoLeadsDateRange = 'today' | '7d' | '30d' | 'month';
export const DEMO_LEADS_DATE_RANGES: DemoLeadsDateRange[] = ['today', '7d', '30d', 'month'];

const DAY_MS = 24 * 60 * 60 * 1000;

/** from / to (Riyadh days, yyyy-mm-dd) for a preset period; nulls for «all dates». */
export function dateRangeDays(range: DemoLeadsDateRange | null, now = new Date()): { from: string | null; to: string | null } {
  if (!range) return { from: null, to: null };
  const today = toRiyadhDay(now.toISOString());
  const daysAgo = (n: number) => toRiyadhDay(new Date(now.getTime() - n * DAY_MS).toISOString());
  switch (range) {
    case 'today': return { from: today, to: today };
    case '7d': return { from: daysAgo(6), to: today };
    case '30d': return { from: daysAgo(29), to: today };
    case 'month': return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

/** An API date as the Riyadh day yyyy-mm-dd ('' when empty / invalid). */
export function toRiyadhDay(value: string | null | undefined): string {
  const date = parseApiUtc(value);
  if (!date) return '';
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date)
    .reduce<Record<string, string>>((acc, x) => ({ ...acc, [x.type]: x.value }), {});
  return `${p['year']}-${p['month']}-${p['day']}`;
}

/** 1,500 ر.س / SAR 1,500 — null for no value. */
export function formatSar(value: number | null | undefined, lang: string): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const n = formatLocalizedNumber(Math.round(value * 100) / 100, lang);
  return lang === 'en' ? `SAR ${n}` : `${n} ر.س`;
}

/** 2.4% — the API sends a percentage already. */
export function formatPercent(value: number | null | undefined, lang: string): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return `${formatLocalizedNumber(Math.round(value * 10) / 10, lang)}%`;
}

/** The file name from Content-Disposition (filename* first), else the fallback. */
export function fileNameFromDisposition(header: string | null | undefined, fallback: string): string {
  const v = header ?? '';
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(v);
  if (star) {
    try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* fall through */ }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(v);
  return plain ? plain[1].trim() : fallback;
}

// ── Errors ──────────────────────────────────────────────────────────────

/** Codes with their own text under d3.demoLeads.errors.* (guide §1 and §3). */
const LEAD_CODES = new Set([
  'DEMO_LEAD_NOT_FOUND',
  'DEMO_LEAD_ALREADY_DECIDED',
  'DEMO_LEAD_CHANGED',
  'DEMO_LEAD_DATA_ERASED',
  'DEMO_LEAD_REJECT_REASON_INVALID',
  'DEMO_LEADS_DISABLED',
  'DEMO_CAMPAIGN_CODE_TAKEN',
  'DEMO_CAMPAIGN_CODE_INVALID',
  'DEMO_CAMPAIGN_INVALID',
  'DEMO_CAMPAIGN_NOT_FOUND',
]);

/** Codes after which the open request must be reloaded (decided / changed elsewhere, or erased). */
export const LEAD_RELOAD_CODES = new Set(['DEMO_LEAD_ALREADY_DECIDED', 'DEMO_LEAD_CHANGED', 'DEMO_LEAD_DATA_ERASED']);

/**
 * Our own text for the demo-leads codes; any other code (e.g. the trial-account service's
 * DEMO_LIMIT_REACHED, a 403) goes through the demo-accounts handling.
 */
export function demoLeadErrorMessage(e: DemoApiError, translate: TranslateService): string {
  if (e.code && LEAD_CODES.has(e.code)) return translate.instant(`d3.demoLeads.errors.${e.code}`);
  return demoErrorMessage(e, translate);
}
