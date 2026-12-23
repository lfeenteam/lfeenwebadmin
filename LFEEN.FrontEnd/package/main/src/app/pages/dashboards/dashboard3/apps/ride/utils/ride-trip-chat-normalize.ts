import {
  RideChatConversation, RideChatKind, RideChatMessage, RideChatReport, RideChatReportCounts, RideChatReportsPage, RideChatReportsQuery,
  RideChatRole, RideTripChat,
} from '../interfaces/ride-trip-chat.model';

/**
 * TAS-3664: reads the trip-chat relay's answers into the page's shapes. Every field is read
 * defensively (missing → null / 0), so an older or newer relay never breaks the page. An answer
 * wrapped in { data } is accepted too.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));

/** The payload itself, or its `data` when the relay wraps it. */
function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = obj(r['data']);
  return data && !(ownKey in r) ? data : r;
}

export function toChatRole(v: unknown): RideChatRole {
  return (str(v) ?? '').toLowerCase() === 'driver' ? 'driver' : 'rider';
}

export function toChatKind(v: unknown, hasPhoto = false): RideChatKind {
  const k = (str(v) ?? '').toLowerCase();
  if (k === 'photo' || k === 'quick_reply' || k === 'text') return k;
  return hasPhoto ? 'photo' : 'text';
}

export function toChatMessage(raw: unknown): RideChatMessage | null {
  const m = obj(raw);
  const messageId = str(m?.['messageId']) ?? str(m?.['id']);
  if (!m || !messageId) return null;
  const hasPhoto = m['hasPhoto'] === true || !!str(m['photoPath']);
  return {
    messageId,
    senderRole: toChatRole(m['senderRole']),
    kind: toChatKind(m['kind'], hasPhoto),
    text: str(m['text']),
    quickReplyKey: str(m['quickReplyKey']),
    hasPhoto,
    photoPath: str(m['photoPath']),
    sentAtUtc: str(m['sentAtUtc']),
    readAtUtc: str(m['readAtUtc']),
    reportsCount: count(m['reportsCount']),
  };
}

/** Oldest first (sorted again in case; unknown times keep their place). */
function byTime(list: RideChatMessage[]): RideChatMessage[] {
  return list
    .map((x, i) => ({ x, i, t: Date.parse(x.sentAtUtc ?? '') }))
    .sort((a, b) => (Number.isNaN(a.t) || Number.isNaN(b.t) ? a.i - b.i : a.t - b.t || a.i - b.i))
    .map((w) => w.x);
}

function toConversation(raw: unknown): RideChatConversation | null {
  const c = obj(raw);
  if (!c) return null;
  return {
    driverId: str(c['driverId']) ?? '',
    messages: byTime(arr(c['messages']).map(toChatMessage).filter((x): x is RideChatMessage => !!x)),
  };
}

export function toTripChat(raw: unknown, tripId: string): RideTripChat {
  const r = unwrap(raw, 'conversations') ?? {};
  return {
    tripId: str(r['tripId']) ?? tripId,
    openReports: count(r['openReports']),
    hasSafetyIncident: r['hasSafetyIncident'] === true,
    conversations: arr(r['conversations']).map(toConversation).filter((x): x is RideChatConversation => !!x),
  };
}

export function toChatReport(raw: unknown): RideChatReport | null {
  const r = obj(raw);
  const reportId = str(r?.['reportId']) ?? str(r?.['id']);
  if (!r || !reportId) return null;
  const status = (str(r['statusKey']) ?? str(r['status']) ?? '').toLowerCase();
  return {
    reportId,
    tripId: str(r['tripId']) ?? '',
    messageId: str(r['messageId']) ?? '',
    reasonKey: (str(r['reasonKey']) ?? 'other').toLowerCase(),
    reasonText: str(r['reasonText']),
    note: str(r['note']),
    reporterRole: toChatRole(r['reporterRole']),
    reportedAtUtc: str(r['reportedAtUtc']),
    statusKey: status === 'reviewed' ? 'reviewed' : 'open',
    reviewedAtUtc: str(r['reviewedAtUtc']),
    reviewedBy: str(r['reviewedBy']),
    reviewNote: str(r['reviewNote']),
    messageSenderRole: toChatRole(r['messageSenderRole']),
    messageKind: toChatKind(r['messageKind']),
    messageText: str(r['messageText']),
    messageQuickReplyKey: str(r['messageQuickReplyKey']),
    messageSentAtUtc: str(r['messageSentAtUtc']),
  };
}

export function toReportCounts(raw: unknown): RideChatReportCounts {
  const c = obj(raw);
  return { open: count(c?.['open']), reviewed: count(c?.['reviewed']) };
}

export function toChatReportsPage(raw: unknown, q: RideChatReportsQuery): RideChatReportsPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toChatReport).filter((x): x is RideChatReport => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const total = Math.max(0, num(r['total']) ?? num(r['totalCount']) ?? items.length);
  return {
    items,
    total,
    page: Math.max(1, num(r['page']) ?? num(r['pageNumber']) ?? q.page),
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    counts: toReportCounts(r['counts']),
  };
}
