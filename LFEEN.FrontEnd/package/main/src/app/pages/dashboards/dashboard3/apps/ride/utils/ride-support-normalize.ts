import {
  RIDE_SUPPORT_OUTCOMES, RideSupportCase, RideSupportCounts, RideSupportDetail, RideSupportMessage, RideSupportPage, RideSupportStatus,
  RideSupportThread,
} from '../interfaces/ride-support.model';
import { toTripDetail } from './ride-trips-normalize';

/**
 * TAS-3673: reads the support-cases relay's answers into the page's shapes. Every field is read
 * defensively (missing → null / '' / false), so an older or newer relay never breaks the page. An
 * answer wrapped in { data } is accepted too, and a few likely names are read for each person.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));

/** The first non-empty text among the keys (a plain value, or an object's name). */
function pick(r: Raw, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = r?.[k];
    const s = str(v) ?? str(obj(v)?.['name']) ?? str(obj(v)?.['fullName']);
    if (s) return s;
  }
  return null;
}

/** The payload itself, or its `data` when the relay wraps it. */
function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = obj(r['data']);
  return data && !(ownKey in r) ? data : r;
}

const STATUSES: readonly RideSupportStatus[] = ['open', 'in_review', 'resolved'];

/**
 * Who closed the case. When the reporter closed it from the app the relay sends their role
 * (rider / driver) instead of a name: read as null, which the page shows as "closed by the reporter".
 */
function closer(v: string | null): string | null {
  return v && ['rider', 'driver', 'reporter', 'owner'].includes(v.toLowerCase()) ? null : v;
}

export function toSupportStatus(v: unknown): RideSupportStatus {
  const key = (str(v) ?? '').toLowerCase().replace(/[\s-]/g, '_') as RideSupportStatus;
  if (STATUSES.includes(key)) return key;
  return key === ('inreview' as RideSupportStatus) ? 'in_review' : 'open';
}

export function toSupportCase(raw: unknown): RideSupportCase | null {
  const c = obj(raw);
  const caseId = str(c?.['caseId']) ?? str(c?.['id']);
  if (!c || !caseId) return null;
  return {
    caseId,
    tripId: str(c['tripId']) ?? '',
    kind: (str(c['kind']) ?? '').toLowerCase(),
    reporterRole: (str(c['reporterRole']) ?? '').toLowerCase(),
    reporterName: pick(c, 'reporterName', 'reporter') ?? '',
    captainName: pick(c, 'captainName', 'driverName', 'captain', 'driver') ?? '',
    categoryKey: str(c['categoryKey']),
    categoryText: str(c['categoryText']),
    description: str(c['description']) ?? '',
    statusKey: toSupportStatus(c['statusKey'] ?? c['status']),
    statusText: str(c['statusText']),
    openedAtUtc: str(c['openedAtUtc']) ?? str(c['createdAtUtc']),
    chatOpen: c['chatOpen'] === true,
    chatOpenUntilUtc: str(c['chatOpenUntilUtc']),
    answerKey: str(c['answerKey'])?.toLowerCase() ?? null,
    answeredAtUtc: str(c['answeredAtUtc']),
    takenBy: pick(c, 'takenByName', 'takenBy', 'reviewedByName', 'reviewedBy', 'assignedToName', 'assignedTo'),
    takenAtUtc: str(c['takenAtUtc']) ?? str(c['reviewStartedAtUtc']),
    resolvedBy: c['closedByReporter'] === true ? null : closer(pick(c, 'resolvedByName', 'resolvedBy')),
    resolvedAtUtc: str(c['resolvedAtUtc']),
    outcomeKey: (str(c['outcomeKey']) ?? str(c['outcome']))?.toLowerCase() ?? null,
    outcomeText: str(c['outcomeText']),
    // TAS-3818: the conversation's state (absent on an older relay).
    messagesCount: count(c['messagesCount']),
    lastMessageAtUtc: str(c['lastMessageAtUtc']),
    lastMessageSenderKey: str(c['lastMessageSenderKey'])?.toLowerCase() ?? null,
    awaitingSupportReply: c['awaitingSupportReply'] === true,
    unansweredMessagesCount: count(c['unansweredMessagesCount']),
    awaitingReplySinceUtc: str(c['awaitingReplySinceUtc']),
  };
}

export function toSupportCounts(raw: unknown): RideSupportCounts {
  const c = obj(raw);
  const awaiting = num(c?.['awaitingReply']);
  return {
    open: count(c?.['open']),
    inReview: count(c?.['inReview'] ?? c?.['in_review']),
    openLostItems: count(c?.['openLostItems']),
    openComplaints: count(c?.['openComplaints']),
    oldestOpenAtUtc: str(c?.['oldestOpenAtUtc']),
    awaitingReply: awaiting === null ? null : Math.max(0, Math.round(awaiting)),
  };
}

/** TAS-3818: one message; null without an id. An unknown sender reads as the reporter's. */
export function toSupportMessage(raw: unknown): RideSupportMessage | null {
  const m = obj(raw);
  const messageId = str(m?.['messageId']) ?? str(m?.['id']);
  if (!m || !messageId) return null;
  const sender = (str(m['senderKey']) ?? str(m['sender']) ?? '').toLowerCase();
  const senderKey = sender === 'support' ? 'support' : 'reporter';
  return {
    messageId,
    senderKey,
    // A support name is for admins; a reporter's message never carries one.
    senderName: senderKey === 'support' ? str(m['senderName']) : null,
    text: str(m['text']),
    hasPhoto: m['hasPhoto'] === true,
    sentAtUtc: str(m['sentAtUtc']) ?? str(m['createdAtUtc']),
  };
}

/** TAS-3818: a case's conversation, kept oldest first whatever order it came in. */
export function toSupportThread(raw: unknown, caseId: string): RideSupportThread {
  const r = unwrap(raw, 'messages') ?? {};
  const t = (s: string | null) => Date.parse(s ?? '') || 0;
  const messages = arr(r['messages'])
    .map(toSupportMessage)
    .filter((x): x is RideSupportMessage => !!x)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => t(a.m.sentAtUtc) - t(b.m.sentAtUtc) || a.i - b.i)
    .map((x) => x.m);
  return {
    caseId: str(r['caseId']) ?? caseId,
    canSend: r['canSend'] === true,
    messages,
  };
}

export function toSupportPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideSupportPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toSupportCase).filter((x): x is RideSupportCase => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    counts: toSupportCounts(r['counts']),
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalCount,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
  };
}

/**
 * One case's details. The case may come under `case` / `supportCase` / `item`, or flat beside
 * canTake / canResolve / outcomes / trip.
 */
export function toSupportDetail(raw: unknown, caseId: string): RideSupportDetail {
  const r = unwrap(raw, 'canResolve') ?? {};
  const inner = obj(r['case']) ?? obj(r['supportCase']) ?? obj(r['item']) ?? r;
  const supportCase = toSupportCase(inner) ?? toSupportCase({ ...inner, caseId }) ?? (toSupportCase({ caseId }) as RideSupportCase);
  const tripRaw = obj(r['trip']);
  const outcomes = arr(r['outcomes']).map((o) => str(o) ?? str(obj(o)?.['key'])).filter((x): x is string => !!x);
  return {
    supportCase,
    resolutionNote: str(r['resolutionNote']) ?? str(inner?.['resolutionNote']),
    canTake: r['canTake'] === true,
    canResolve: r['canResolve'] === true,
    outcomes: outcomes.length ? outcomes : [...(RIDE_SUPPORT_OUTCOMES[supportCase.kind] ?? [])],
    trip: tripRaw ? toTripDetail(tripRaw, supportCase.tripId) : null,
  };
}
