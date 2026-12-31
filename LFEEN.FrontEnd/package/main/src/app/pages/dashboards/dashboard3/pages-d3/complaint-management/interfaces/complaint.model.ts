import { AR_LOCALE } from 'src/app/utils/locale-format.util';
import { hasPermission } from 'src/app/guards/page-access';

export type ComplaintStatus ='new' | 'bot' | 'in_progress' | 'closed' | 'pending' | 'replied' | 'resolved';

/** Statuses where no agent has engaged yet ('bot' = still with the virtual assistant). */
export function isUnengagedStatus(status: ComplaintStatus): boolean {
  return status === 'new' || status === 'bot';
}

/** Arabic locale for the complaint screens — the admin-wide one (Gregorian, Latin digits). */
export const AR_DATE_LOCALE = AR_LOCALE;
export type ComplaintTab    = 'customers' | 'hosts' | 'resolved' | 'ratings' | 'employees';

export interface Ticket {
  externalId: string;
  ticketNumber: string;
  propertyId: number | null;
  propertyExternalId: string | null;
  propertyName: string | null;
  /** BUG-4108: the account (business) the ticket was opened from — SupportTicket.AccountId.
   * Null on old tickets saved without an account; never guessed from the user's memberships. */
  accountId?: string | null;
  accountName?: string | null;
  createdByName: string | null;
  subject: string;
  department: string;
  departmentName: string;
  status: string | number;
  statusName: string;
  priority: string;
  priorityName: string;
  createdAt: string;
  updatedAt: string;
  lastMessageAtUtc: string | null;
  assignedAdminUserId: string | null;
  assignedAdminName: string | null;
  /** Requested from the backend — optional until the API sends them. */
  assignedAtUtc?: string | null;
  lastAgentReplyAtUtc?: string | null;
  /** BUG-2453: which app opened the ticket. Missing on older backends → treat as HostApp. */
  source?: TicketSource;
  /** Ready-to-show source label ("مضيف" / "عامل"). */
  sourceName?: string | null;
  /** True for tickets opened from the service (worker) app. Use this, not senderType —
   * worker messages come back as senderType "Merchant" on purpose. */
  isFromWorker?: boolean;
  /** TAS-3545: true for tickets opened by a Lfeen Ride captain from the driver app. They have
   * no account or building (accountId/propertyId are always null); captain messages also come
   * back as senderType "Merchant". Missing on older backends → false. */
  isFromDriver?: boolean;
}

/** GET /api/tickets `source`: the app the ticket was opened from. DriverApp = a Lfeen Ride captain (TAS-3545). */
export type TicketSource = 'HostApp' | 'ServiceApp' | 'DriverApp';

export interface TicketListResponse {
  data: Ticket[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
  stats: null;
}

export interface TicketQueryParams {
  propertyId?: number;
  assignedAdminUserId?: string;
  // GET /api/tickets: status/priority take numeric codes as strings ('1','2'…),
  // department takes the host-ticket enum name ('Technical', 'Payments'…) — see
  // HOST_TICKET_DEPARTMENT_OPTIONS; client-ticket names (General/Payment…) are rejected. All sent verbatim.
  status?: string;
  department?: string;
  priority?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  /** ServiceApp = worker tickets only, HostApp = host tickets only, omitted = all. */
  source?: TicketSource;
  /** BUG-3902: true = every status except Resolved/Closed, false = only those, omitted = all.
   * Filtered server-side, so totalCount/totalPages count only the matching tickets. */
  isOpen?: boolean;
  page?: number;
  pageSize?: number;
}

export const HOST_TICKETS_PAGE_SIZE = 20;

/** BUG-3902: the hosts tab with no status picked is the open work queue (like the customers
 * tab); a picked status is sent alone, so Resolved/Closed stay reachable from the filter. */
export function hostTicketsIsOpen(status: string | null | undefined): true | undefined {
  return status ? undefined : true;
}

export const HOST_TICKET_SOURCE_OPTIONS: { value: TicketSource; labelKey: string }[] = [
  { value: 'HostApp', labelKey: 'd3.complaints.hostFilters.source.host' },
  { value: 'ServiceApp', labelKey: 'd3.complaints.hostFilters.source.worker' },
  { value: 'DriverApp', labelKey: 'd3.complaints.hostFilters.source.driver' },
];

/** A `source` filter value from the URL / dropdown, or null when it isn't one we send. */
export function toTicketSource(value: string | null | undefined): TicketSource | null {
  return HOST_TICKET_SOURCE_OPTIONS.some(o => o.value === value) ? (value as TicketSource) : null;
}

// GET /api/tickets status codes: 1=New, 2=PendingAdminReply, 3=WaitingMerchant, 4=Resolved, 5=Closed.
// BUG-3935: every status a row can show, labelled with the row badge keys (mapTicketStatus)
// so the filter reads the same as the badges.
export const HOST_TICKET_STATUS_OPTIONS: { value: string; labelKey: string }[] = [
  { value: '1', labelKey: 'd3.complaints.status.new' },
  { value: '2', labelKey: 'd3.complaints.status.pending' },
  { value: '3', labelKey: 'd3.complaints.status.inProgress' },
  { value: '4', labelKey: 'd3.complaints.status.resolved' },
  { value: '5', labelKey: 'd3.complaints.status.closed' },
];

// GET /api/tickets department names: Technical=1, Payments=2, Bookings=3, Other=4.
// Host tickets have their own enum — not the client-tickets one (General/Booking/Payment/Account).
export const HOST_TICKET_DEPARTMENT_OPTIONS: { value: string; labelKey: string }[] = [
  { value: 'Technical', labelKey: 'd3.complaints.hostFilters.dept.technical' },
  { value: 'Payments',  labelKey: 'd3.complaints.hostFilters.dept.payments' },
  { value: 'Bookings',  labelKey: 'd3.complaints.hostFilters.dept.bookings' },
  { value: 'Other',     labelKey: 'd3.complaints.hostFilters.dept.other' },
];

// GET /api/tickets priority codes: 1=Low, 2=Normal, 3=High, 4=Urgent.
export const HOST_TICKET_PRIORITY_OPTIONS: { value: string; labelKey: string }[] = [
  { value: '1', labelKey: 'd3.complaints.customerFilters.priority.low' },
  { value: '2', labelKey: 'd3.complaints.customerFilters.priority.normal' },
  { value: '3', labelKey: 'd3.complaints.customerFilters.priority.high' },
  { value: '4', labelKey: 'd3.complaints.customerFilters.priority.urgent' },
];

export interface TicketPropertyFilterItem {
  propertyId: number;
  name: string;
}

export interface TicketMessage {
  externalId: string;
  senderType: number | string;
  senderTypeName: string;
  senderUserId: string;
  senderName: string;
  adminSenderRole?: string | null;
  adminSenderDepartment?: string | null;
  body: string;
  isInternalNote: boolean;
  createdAt: string;
  /** First file only — kept by the API for clients that read a single file. */
  attachment?: TicketAttachment | null;
  /** BUG-4465: every file of the message (a host can attach up to 5). */
  attachments?: TicketAttachment[] | null;
}

/** BUG-4465: all files of a message — `attachments[]` when sent, plus `attachment` when it
 * isn't already in that list (older API builds send `attachment` only). No duplicates. */
export function messageAttachments(m: Pick<TicketMessage, 'attachment' | 'attachments'> | null | undefined): TicketAttachment[] {
  if (!m) return [];
  const list = Array.isArray(m.attachments) ? m.attachments.filter(a => !!a) : [];
  // `attachment` is the list's first file, so putting it first keeps the order; an
  // id-less `attachment` next to a list can't be matched, so the list wins then.
  const first = m.attachment && (list.length === 0 || m.attachment.externalId) ? [m.attachment] : [];
  const seen = new Set<string>();
  return [...first, ...list].filter(a => {
    if (!a.externalId) return true;
    if (seen.has(a.externalId)) return false;
    seen.add(a.externalId);
    return true;
  });
}

export interface TicketAttachment {
  externalId: string;
  fileName: string;
  /** Signed link that downloads the file under its name (Content-Disposition: attachment). */
  fileUrl: string;
  /** BUG-2409: same file signed with Content-Disposition: inline, so the browser shows it. */
  previewUrl?: string | null;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

/** BUG-2409: ticket attachment links are R2 URLs signed for 15 minutes. After this long
 * the page fetches the ticket again for a fresh link before opening a file. */
export const TICKET_ATTACHMENT_URL_FRESH_MS = 12 * 60 * 1000;

/** BUG-2409: same reply-attachment rules the server enforces and the host app checks
 * (BUG-1926): images, PDF, Word and Excel, at most 10 MB, name at most 255 characters. */
export const TICKET_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const TICKET_ATTACHMENT_NAME_MAX_LENGTH = 255;
const TICKET_ATTACHMENT_TYPES: Record<string, string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
};

export const TICKET_ATTACHMENT_ACCEPT = [
  ...new Set(Object.values(TICKET_ATTACHMENT_TYPES).flat()),
  ...Object.keys(TICKET_ATTACHMENT_TYPES).map(ext => `.${ext}`),
].join(',');

/** The extension must be allowed and the MIME type must belong to it, so a renamed file
 * (video.mp4 → video.pdf) is refused. Some systems send no type: the extension decides then. */
export function isAllowedTicketAttachment(file: File): boolean {
  const extension = (file.name.split('.').pop() || '').toLowerCase();
  const allowedTypes = TICKET_ATTACHMENT_TYPES[extension];
  if (!allowedTypes || !file.name.includes('.')) return false;
  const type = (file.type || '').toLowerCase();
  return !type || allowedTypes.includes(type);
}

export type TicketAttachmentRejection = 'type' | 'size' | 'name' | 'empty';

/** Why a reply attachment can't be sent, or null when it's fine. */
export function ticketAttachmentRejection(file: File): TicketAttachmentRejection | null {
  if (!isAllowedTicketAttachment(file)) return 'type';
  if (file.name.length > TICKET_ATTACHMENT_NAME_MAX_LENGTH) return 'name';
  if (file.size <= 0) return 'empty';
  if (file.size > TICKET_ATTACHMENT_MAX_BYTES) return 'size';
  return null;
}

/** Finds an attachment by id anywhere in a ticket (initial message, replies, legacy list). */
export function findTicketAttachment(ticket: TicketDetail, externalId: string): TicketAttachment | null {
  const all = [
    ...messageAttachments(ticket.initialMessage),
    ...(ticket.messages ?? []).flatMap(m => messageAttachments(m)),
    ...(ticket.attachments ?? []),
  ];
  return all.find(a => !!a && a.externalId === externalId) ?? null;
}

export interface TicketStatusHistory {
  fromStatus: string | null;
  toStatus: string;
  /** GET api/tickets/{id} sends the name ("Merchant" / "Admin" / "System"); the numeric
   * codes (1 / 2 / 3) are accepted too (BUG-4256). */
  changedByType: string | number;
  changedByUserId: string;
  changedByName: string;
  adminSenderRole: string | null;
  adminSenderDepartment: string | null;
  note: string | null;
  createdAt: string;
}

export interface UpdateStatusRequest {
  status: string;
  note?: string;
}

export interface UpdateClientTicketStatusRequest {
  status: string;
  note?: string;
}

export interface TicketActionResult {
  externalId: string;
  message: string;
  reply: TicketMessage;
}

export interface TicketDetail {
  externalId: string;
  ticketNumber: string;
  subject: string;
  status: string;
  statusName: string;
  priority: string;
  department: string;
  departmentName?: string;
  propertyName?: string;
  /** BUG-4108: the ticket's own account (SupportTicket.AccountId) — null on old tickets. */
  accountId?: string | null;
  accountName?: string | null;
  createdByName?: string | null;
  assignedAdminUserId: string | null;
  assignedAdminName: string | null;
  createdByType: string;
  createdByUserId: string;
  closedAtUtc: string | null;
  /** BUG-4256: changes with any status change, not only with messages. */
  updatedAt?: string | null;
  lastMessageAtUtc?: string | null;
  source?: TicketSource;
  sourceName?: string | null;
  isFromWorker?: boolean;
  /** TAS-3545: opened by a Lfeen Ride captain (no account / building). */
  isFromDriver?: boolean;
  initialMessage: TicketMessage;
  messages: TicketMessage[];
  attachments?: TicketAttachment[];
  statusHistory: TicketStatusHistory[];
}

export interface ChatMessageAttachment {
  fileName: string;
  url: string;
  contentType: string;
}

export interface ChatMessage {
  id: string;
  senderRole: 'client' | 'support' | 'bot';
  senderName: string;
  senderNameEn?: string;
  content: string;
  contentEn?: string;
  timestamp: string;
  timestampEn?: string;
  createdAtUtc: string;
  attachment?: ChatMessageAttachment | null;
  /** Buttons a bot message offered — used to show the client's reply (sent as the option
   * key, e.g. "payment") by its label instead. */
  options?: ClientChatMessageOption[];
  /** BUG-4464: a conversation event (escalated, agent joined, ended by the client…) that the
   * core keeps in the same history as messages. Shown as a timeline line, not a bubble. */
  isEvent?: boolean;
  /** The core's EventType for an event (e.g. "EscalatedToAgent"); null for plain messages. */
  eventType?: string | null;
}

/** BUG-4464: the core marks a conversation event with Kind "Event" (and an EventType). A
 * missing kind (older API builds) is a plain message. */
export function isChatEvent(m: { kind?: string | null; eventType?: string | null } | null | undefined): boolean {
  if (!m) return false;
  if (typeof m.kind === 'string' && m.kind.trim().toLowerCase() === 'event') return true;
  return typeof m.eventType === 'string' && m.eventType.trim() !== '';
}

export interface ClientTicket {
  externalId: string;
  chatExternalId?: string;
  sessionNumber?: string;
  /** Older responses used this name — sessionNumber is what the API returns now. */
  ticketNumber?: string;
  subject: string;
  department: string;
  status: string;
  currentHandler?: string;
  priority: string;
  clientName: string | null;
  /** BUG-4107: the client's own user id (links to clients/{userId}) and phone — tells apart
   * clients sharing the same name. Optional until every API build sends them. */
  clientUserId?: string | null;
  clientPhone?: string | null;
  assignedAgentName: string | null;
  /** Requested from the backend — optional until the API sends them. */
  assignedAgentUserId?: string | null;
  assignedAtUtc?: string | null;
  lastAgentReplyAtUtc?: string | null;
  lastMessagePreview: string | null;
  lastMessageAtUtc: string | null;
  createdAt: string;
}

export interface ClientTicketListResponse {
  data: ClientTicket[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
}

export interface ClientTicketMessageAttachment {
  externalId: string;
  fileName: string;
  url: string;
  contentType: string;
  sizeBytes: number;
}

export interface ClientTicketMessage {
  externalId: string;
  senderType: string;
  senderName: string;
  body: string;
  attachment: ClientTicketMessageAttachment | null;
  createdAt: string;
  /** BUG-4464: "Message" | "Event" — optional until every API build sends it. */
  kind?: string | null;
  eventType?: string | null;
}

export interface ClientTicketStatusHistoryEntry {
  fromStatus: string | null;
  toStatus: string;
  changedBy: string;
  note: string | null;
  createdAt: string;
}

export interface ClientTicketDetail {
  relatedBookingId: string | null;
  closedAtUtc: string | null;
  messages: ClientTicketMessage[];
  hasMoreMessages?: boolean;
  statusHistory: ClientTicketStatusHistoryEntry[];
  externalId: string;
  chatExternalId?: string;
  sessionNumber?: string;
  /** Older responses used this name — sessionNumber is what the API returns now. */
  ticketNumber?: string;
  subject: string;
  department: string;
  status: string;
  currentHandler?: string;
  priority: string;
  clientName: string | null;
  /** BUG-4107: see ClientTicket.clientUserId / clientPhone. */
  clientUserId?: string | null;
  clientPhone?: string | null;
  assignedAgentName: string | null;
  /** Optional until every API build sends it. */
  assignedAgentUserId?: string | null;
  lastMessagePreview: string | null;
  lastMessageAtUtc: string | null;
  createdAt: string;
}

export interface ClientChatMessageOption {
  key: string;
  labelAr: string;
  labelEn: string;
}

export interface ClientChatMessageOptions {
  interactionId: string;
  inputType: string;
  options: ClientChatMessageOption[];
}

export interface ClientChatMessage {
  externalId: string;
  /** 'Client' | 'Bot' | 'Agent' — anything other than 'Client' renders as a support bubble. */
  senderType: string;
  senderName: string;
  body: string;
  options: ClientChatMessageOptions | null;
  attachment: ClientTicketMessageAttachment | null;
  createdAt: string;
  /** BUG-4464: "Message" | "Event" — optional until every API build sends it. */
  kind?: string | null;
  eventType?: string | null;
}

export interface ClientChatSession {
  externalId: string;
  sessionNumber: string;
  department: string;
  status: string;
  currentHandler: string;
  assignedAgentName: string | null;
  createdAt: string;
  closedAtUtc: string | null;
  messages: ClientChatMessage[];
  hasMoreMessages: boolean;
}

// GET /api/client-tickets/{ticketExternalId}/messages?before={oldest loaded messageId} —
// paginates older messages within a single session once its hasMoreMessages is true.
export interface ClientTicketMessagesPage {
  messages: ClientChatMessage[];
  hasMore: boolean;
}

// GET /api/client-chats/{chatExternalId} — a chat can hold multiple sessions over time
// (e.g. re-escalations); currentSessionExternalId points at the one currently active.
export interface ClientChat {
  externalId: string;
  currentSessionExternalId: string;
  clientLastReadAtUtc: string | null;
  agentLastReadAtUtc: string | null;
  sessions: ClientChatSession[];
}

export interface ClientTicketQueryParams {
  // Enum params are the API's own string names (status=PendingAgent, department=Booking,
  // priority=High …) — GET /api/client-tickets does not accept numeric codes.
  // BUG-3917: several statuses go as a repeated ?status=A&status=B (matched as "any of").
  // Never join them with a comma — the API ORs "A,B" bitwise into an unrelated status.
  status?: string | string[];
  department?: string;
  priority?: string;
  assignedAgentUserId?: string;
  search?: string;
  /** true = every status except Resolved/ClosedByClient/ClosedByAdmin, false = only those,
   * omitted = all statuses. Filtered server-side so page size and totalCount stay accurate. */
  isOpen?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ClientTicketQueueQueryParams {
  department?: string;
  page?: number;
  pageSize?: number;
}

export const CLIENT_TICKETS_PAGE_SIZE = 8;

// `value` is the status name GET /api/client-tickets filters on. The customers tab always
// sends isOpen=true, so only open statuses belong here — Resolved/Closed* live in the
// "resolved" tab. Labels reuse the row badge keys so the filter matches what rows show.
// BUG-3917: `statuses` are the API statuses each option covers — the same grouping as
// mapClientTicketStatus, so "In Progress" returns every row badged "In Progress"
// (Assigned + InProgress) and "Replied" finds the tickets waiting on the client.
export const CLIENT_TICKET_STATUS_OPTIONS: { value: string; labelKey: string; statuses: string[] }[] = [
  { value: 'BotHandling',      labelKey: 'd3.complaints.status.bot',        statuses: ['BotHandling'] },
  { value: 'PendingAgent',     labelKey: 'd3.complaints.status.pending',    statuses: ['PendingAgent'] },
  { value: 'Assigned',         labelKey: 'd3.complaints.status.inProgress', statuses: ['Assigned', 'InProgress'] },
  { value: 'WaitingForClient', labelKey: 'd3.complaints.status.replied',    statuses: ['WaitingForClient'] },
];

/** The API statuses to send for a customers-tab status filter value; undefined = no filter.
 * A value that is not one of the options is sent as-is. */
export function clientTicketStatusesFor(value: string | null | undefined): string[] | undefined {
  if (!value) return undefined;
  return CLIENT_TICKET_STATUS_OPTIONS.find(o => o.value === value)?.statuses ?? [value];
}

// department / priority filter values — the same string names the API expects.
export const CLIENT_TICKET_DEPARTMENT_OPTIONS: { value: string; labelKey: string }[] = [
  { value: 'General',   labelKey: 'd3.complaints.customerFilters.dept.general' },
  { value: 'Booking',   labelKey: 'd3.complaints.customerFilters.dept.booking' },
  { value: 'Payment',   labelKey: 'd3.complaints.customerFilters.dept.payment' },
  { value: 'Technical', labelKey: 'd3.complaints.customerFilters.dept.technical' },
  { value: 'Account',   labelKey: 'd3.complaints.customerFilters.dept.account' },
];

/** BUG-2525: ticket subjects come back as raw topic values in either language and any casing
 * ("payment", "Refund", "General FAQ", "الحجوزات"…) with no subjectEn. Known topics map to an
 * i18n key so they read in the admin's language; anything else (free text) is shown as-is. */
const KNOWN_TICKET_SUBJECTS: { labelKey: string; aliases: string[] }[] = [
  { labelKey: 'd3.complaints.subjects.payment',    aliases: ['payment', 'payments', 'الدفع', 'المدفوعات'] },
  { labelKey: 'd3.complaints.subjects.refund',     aliases: ['refund', 'refunds', 'الاسترداد', 'الاسترجاع', 'استرداد', 'استرجاع'] },
  { labelKey: 'd3.complaints.subjects.booking',    aliases: ['booking', 'bookings', 'الحجوزات', 'الحجز', 'حجز'] },
  { labelKey: 'd3.complaints.subjects.generalFaq', aliases: ['generalfaq', 'faq', 'الأسئلة الشائعة', 'الاسئلة الشائعة', 'أسئلة شائعة', 'اسئلة شائعة'] },
  { labelKey: 'd3.complaints.subjects.complaint',  aliases: ['complaint', 'complaints', 'شكوى', 'الشكاوى'] },
  { labelKey: 'd3.complaints.subjects.general',    aliases: ['general', 'عام'] },
  { labelKey: 'd3.complaints.subjects.technical',  aliases: ['technical', 'تقني', 'الدعم الفني'] },
  { labelKey: 'd3.complaints.subjects.account',    aliases: ['account', 'الحساب'] },
];

/** Latin: case-insensitive and ignoring spaces/_/- ("General FAQ" = "general_faq" = "GeneralFaq").
 * Arabic: trimmed, inner whitespace collapsed. */
function normalizeSubject(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return /^[A-Za-z\s_-]+$/.test(trimmed) ? trimmed.toLowerCase().replace(/[\s_-]/g, '') : trimmed;
}

const SUBJECT_KEY_BY_ALIAS = new Map<string, string>(
  KNOWN_TICKET_SUBJECTS.flatMap(s => s.aliases.map(a => [normalizeSubject(a), s.labelKey] as [string, string]))
);

/** i18n key for a known ticket topic, or null when the subject is free text. */
export function ticketSubjectLabelKey(subject: string | null | undefined): string | null {
  if (!subject) return null;
  return SUBJECT_KEY_BY_ALIAS.get(normalizeSubject(subject)) ?? null;
}

export const CLIENT_TICKET_PRIORITY_OPTIONS: { value: string; labelKey: string }[] = [
  { value: 'Low',    labelKey: 'd3.complaints.customerFilters.priority.low' },
  { value: 'Normal', labelKey: 'd3.complaints.customerFilters.priority.normal' },
  { value: 'High',   labelKey: 'd3.complaints.customerFilters.priority.high' },
  { value: 'Urgent', labelKey: 'd3.complaints.customerFilters.priority.urgent' },
];

// String names the backend's status field actually accepts on PATCH /api/client-tickets/{id}/status.
// Only these four are ever set manually by an agent — the rest (BotHandling, PendingAgent,
// Assigned, ClosedByClient) are system-driven.
export const CLIENT_TICKET_STATUS = {
  InProgress: 'InProgress',
  WaitingForClient: 'WaitingForClient',
  Resolved: 'Resolved',
  ClosedByAdmin: 'ClosedByAdmin',
} as const;

/** The complaints page's permission modules (PAGE_ACCESS.complaints) — for
 * `PermissionService.canWrite`, so view-only admins get no reply/close/assign (BUG-2739). */
export { COMPLAINT_PERMISSION_PREFIXES } from 'src/app/guards/page-access';

/** The merchant tickets permission module (hosttickets/tickets are older names of it). */
const HOST_TICKET_PERMISSION_PREFIXES = ['merchanttickets', 'hosttickets', 'tickets'];

/** What an admin may do on a ticket — one API permission per action (BUG-4117). */
export interface TicketActions {
  /** POST tickets/{id}/replies · client-tickets/{id}/messages — `<module>.Reply`. */
  reply: boolean;
  /** PATCH …/status (close & resolve) and …/priority — `<module>.Update`. */
  update: boolean;
  /** PATCH tickets/{id}/assignment · client-tickets/{id}/assign, and the employee list — `<module>.Assign`. */
  assign: boolean;
  /** POST client-tickets/{id}/claim — ClientTickets.Claim. Host tickets have no claim. */
  claim: boolean;
}

/**
 * BUG-4117: each ticket button follows the exact permission its API checks, in the ticket's
 * own module — MerchantTickets.* for a host ticket (hosttickets/tickets are older names of it),
 * ClientTickets.* for a client ticket. Any other write permission (another action, the other
 * ticket module, Complaints.Manage) no longer shows a button the API would refuse with 403.
 */
export function ticketActions(permissions: string[] | null | undefined, type: Complaint['type']): TicketActions {
  const modules = type === 'customer' ? ['clienttickets'] : HOST_TICKET_PERMISSION_PREFIXES;
  const holds = (action: string) => modules.some(m => hasPermission(permissions, `${m}.${action}`));
  return {
    reply: holds('reply'),
    update: holds('update'),
    assign: holds('assign'),
    claim: type === 'customer' && holds('claim'),
  };
}

/**
 * BUG-4460: who may (re)assign a ticket. A client ticket needs ClientTickets.Assign itself —
 * PATCH client-tickets/{id}/assign and the employee list (departments/employees) both refuse
 * Reply/Update/Claim, so any other write permission led to a "no permission" dead end.
 * BUG-4117: a host ticket likewise needs MerchantTickets.Assign (PATCH tickets/{id}/assignment).
 */
export function canAssignTicket(permissions: string[] | null | undefined, type: Complaint['type']): boolean {
  return ticketActions(permissions, type).assign;
}

/** Tab strip order on the complaints page. */
export const COMPLAINT_TAB_ORDER: ComplaintTab[] = ['hosts', 'customers', 'resolved', 'ratings', 'employees'];

/**
 * BUG-4124: the permission modules whose view permission each tab's API needs —
 * GET tickets = MerchantTickets.View (hosttickets/tickets are older names of it),
 * GET client-tickets and client ratings = ClientTickets.View*, GET tickets-overview/resolved =
 * TicketsOverview.View, GET complaints = Complaints.View.
 */
export const COMPLAINT_TAB_PERMISSION_MODULES: Record<ComplaintTab, string[]> = {
  hosts:     ['merchanttickets', 'hosttickets', 'tickets'],
  customers: ['clienttickets'],
  resolved:  ['ticketsoverview'],
  ratings:   ['clienttickets'],
  employees: ['complaints'],
};

/**
 * BUG-4124: the complaints tabs this admin may open, in strip order. A tab shows when the
 * admin holds a view permission (`<module>.View…`) of one of its modules. When the admin holds
 * none of these modules at all (page opened through the sidebar key, or permission names this
 * list doesn't know), every tab stays visible as before — each tab still shows "no permission"
 * on a 403 — so nobody loses a tab they could open.
 */
export function visibleComplaintTabs(permissions: string[] | null | undefined): ComplaintTab[] {
  const perms = (permissions ?? []).map(p => (p ?? '').toLowerCase());
  const holdsView = (module: string) => perms.some(p => p.startsWith(module + '.view'));
  const holdsAnyModule = (module: string) => perms.some(p => p.startsWith(module + '.'));
  const allModules = COMPLAINT_TAB_ORDER.flatMap(tab => COMPLAINT_TAB_PERMISSION_MODULES[tab]);
  if (!allModules.some(holdsAnyModule)) return [...COMPLAINT_TAB_ORDER];
  const visible = COMPLAINT_TAB_ORDER.filter(tab => COMPLAINT_TAB_PERMISSION_MODULES[tab].some(holdsView));
  // Never leave the page without a tab strip — the 403 states cover that case.
  return visible.length ? visible : [...COMPLAINT_TAB_ORDER];
}

/**
 * BUG-4459: whether the admin may open a ticket of this type — the resolved tab lists both
 * types for anyone holding TicketsOverview.View, but GET client-tickets/{id} needs
 * ClientTickets.View and GET tickets/{id} needs MerchantTickets.View. Same fallback as
 * visibleComplaintTabs: an admin holding none of the complaints modules keeps the link
 * (the 403 states still cover them).
 */
export function canOpenTicketType(permissions: string[] | null | undefined, type: Complaint['type']): boolean {
  const perms = (permissions ?? []).map(p => (p ?? '').toLowerCase());
  const allModules = COMPLAINT_TAB_ORDER.flatMap(tab => COMPLAINT_TAB_PERMISSION_MODULES[tab]);
  if (!allModules.some(module => perms.some(p => p.startsWith(module + '.')))) return true;
  const modules = COMPLAINT_TAB_PERMISSION_MODULES[type === 'customer' ? 'customers' : 'hosts'];
  return modules.some(module => perms.some(p => p.startsWith(module + '.view')));
}

/** The tab the page opens on: the requested one when visible, else "customers" (the page's
 * long-standing default) when visible, else the first visible tab. */
export function initialComplaintTab(requested: string | null | undefined, visible: ComplaintTab[]): ComplaintTab {
  if (requested && (visible as string[]).includes(requested)) return requested as ComplaintTab;
  if (visible.includes('customers')) return 'customers';
  return visible[0] ?? 'customers';
}

const CLOSED_TICKET_STATUSES = new Set(['resolved', 'closed', 'closedbyclient', 'closedbyadmin', '5']);

/** Whether a host or client ticket is already finished (Resolved / Closed*), so it
 * can no longer be assigned. Host tickets may send the numeric code 5 for Closed. */
export function isClosedTicketStatus(status: string | number | null | undefined, closedAtUtc?: string | null): boolean {
  if (closedAtUtc) return true;
  return status != null && CLOSED_TICKET_STATUSES.has(String(status).toLowerCase());
}

/** Who closed a host ticket, read from its status history (BUG-4256). */
export type TicketCloser = 'system' | 'merchant' | 'admin' | 'unknown';

export interface TicketClosure {
  /** 'resolved': an admin resolved it (status Resolved). 'closed': status Closed — by the
   * system (no merchant reply within 3 days), the merchant, or an admin. */
  kind: 'resolved' | 'closed';
  by: TicketCloser;
  byName: string | null;
  /** closedAtUtc, else the closing history entry's own time. */
  at: string | null;
}

const isResolvedTicketStatus = (s: string | number | null | undefined): boolean =>
  s != null && ['resolved', '4'].includes(String(s).toLowerCase());

export function ticketCloserOf(type: string | number | null | undefined): TicketCloser {
  switch (String(type ?? '').trim().toLowerCase()) {
    case 'system': case '3': return 'system';
    case 'admin': case '2': return 'admin';
    case 'merchant': case '1': return 'merchant';
    default: return 'unknown';
  }
}

/**
 * BUG-4256: how a finished host ticket was finished, or null while it is still open.
 * A Closed ticket is told apart by the last statusHistory entry that moved it to Closed
 * (changedByType System / Merchant / Admin); old tickets without that entry give 'unknown'.
 */
export function ticketClosure(t: Pick<TicketDetail, 'status' | 'closedAtUtc' | 'statusHistory'> | null | undefined): TicketClosure | null {
  if (!t || !isClosedTicketStatus(t.status, t.closedAtUtc)) return null;
  const history = (t.statusHistory ?? []).filter(h => h != null);
  if (isResolvedTicketStatus(t.status)) {
    return { kind: 'resolved', by: 'admin', byName: null, at: t.closedAtUtc ?? null };
  }
  let entry: TicketStatusHistory | undefined;
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (isClosedTicketStatus(h.toStatus) && !isResolvedTicketStatus(h.toStatus)) { entry = h; break; }
  }
  return {
    kind: 'closed',
    by: entry ? ticketCloserOf(entry.changedByType) : 'unknown',
    byName: entry?.changedByName?.trim() || null,
    at: t.closedAtUtc || entry?.createdAt || null,
  };
}

/** BUG-4256: «Last update» — the latest of updatedAt, closedAtUtc, any status change and any
 * message, so a status change (e.g. the system auto-close) moves it, not only a new message. */
export function ticketLastUpdate(t: TicketDetail | null | undefined): string | null {
  if (!t) return null;
  const candidates: (string | null | undefined)[] = [
    t.updatedAt, t.closedAtUtc, t.lastMessageAtUtc,
    t.initialMessage?.createdAt,
    ...(t.messages ?? []).map(m => m?.createdAt),
    ...(t.statusHistory ?? []).map(h => h?.createdAt),
  ];
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const c of candidates) {
    if (!c) continue;
    const ms = new Date(c).getTime();
    if (Number.isFinite(ms) && ms > bestMs) { bestMs = ms; best = c; }
  }
  return best;
}

export interface TicketsOverviewItem {
  externalId: string;
  ticketNumber: string;
  ticketType: 'Client' | 'Merchant';
  userName: string | null;
  /** BUG-4108: the ticket's own account (st.AccountId) — host tickets only. */
  accountId?: string | null;
  accountName?: string | null;
  /** BUG-4107: client tickets only — the client's user id (profile link) and phone.
   * Null on host rows; absent on older API responses. */
  clientUserId?: string | null;
  clientPhone?: string | null;
  subject: string;
  /** English label of a known topic (null for free text) — BUG-2525. */
  subjectEn?: string | null;
  repliedAtUtc: string | null;
  createdAt: string;
  /** Real final status (e.g. Resolved, ClosedByClient, ClosedByAdmin). */
  status?: string | null;
  /** True when the requester (client/host) closed it themselves. */
  closedBySelf?: boolean | null;
  /** BUG-4126: host tickets — who moved it to Closed (last statusHistory entry):
   * Merchant / Admin / System. Absent on older API responses. */
  closedByType?: string | number | null;
  /** BUG-4822: which app opened a host ticket (null on client rows). Absent on older API responses. */
  source?: TicketSource | null;
  sourceName?: string | null;
  /** BUG-4822: true for a Lfeen Ride captain's ticket (source DriverApp) — still ticketType "Merchant". */
  isFromDriver?: boolean | null;
  /** BUG-5236: true for a worker's ticket (source ServiceApp), if the API sends it — source is enough. */
  isFromWorker?: boolean | null;
}

/** How a ticket in the "resolved" tab actually ended — drives its status badge. */
export type ResolvedOutcome = 'closedBySelf' | 'closedByAdmin' | 'autoClosed' | 'resolvedByAgent';

export interface TicketsOverviewResponse {
  data: TicketsOverviewItem[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
}

export interface TicketsOverviewQueryParams {
  type?: 'Client' | 'Merchant';
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export const RESOLVED_TYPE_OPTIONS: { value: 'Client' | 'Merchant'; labelKey: string }[] = [
  { value: 'Client', labelKey: 'd3.complaints.table.typeClient' },
  { value: 'Merchant', labelKey: 'd3.complaints.table.typeMerchant' },
];

export const RESOLVED_TICKETS_PAGE_SIZE = 8;

export interface Complaint {
  id: string;
  /** GET /api/client-chats/{chatExternalId} — only set for customer-type complaints. */
  chatExternalId?: string;
  ticketId: string;
  clientName: string;
  clientNameEn?: string;
  clientInitials: string;
  clientCode: string;
  /** BUG-4107: customer tickets — the client's user id (profile link) and phone, null when unknown. */
  clientUserId?: string | null;
  clientPhone?: string | null;
  status: ComplaintStatus;
  date: string;
  dateEn?: string;
  type: 'customer' | 'host';
  resolved: boolean;
  messages: ChatMessage[];
  /** Whether older messages exist beyond what's currently loaded (customer chats only). */
  hasMoreMessages?: boolean;
  subject?: string;
  subjectEn?: string;
  replyDate?: string;
  replyDateEn?: string;
  /** "resolved" tab only — how the ticket ended. */
  resolvedOutcome?: ResolvedOutcome;
  assignedAdminUserId?: string | null;
  assignedAdminName?: string | null;
  propertyName?: string | null;
  /** BUG-4108: host tickets — the account the ticket was opened from (null when unknown). */
  accountId?: string | null;
  accountName?: string | null;
  departmentName?: string;
  /** Raw department enum name from the client-tickets API (e.g. "General"); localized in the table. */
  department?: string;
  priorityName?: string;
  priorityRaw?: string;
  lastMessageAtUtc?: string | null;
  assignedAtUtc?: string | null;
  lastAgentReplyAtUtc?: string | null;
  /** Host tickets only — opened from the service (worker) app. Still type 'host'. */
  isFromWorker?: boolean;
  /** TAS-3545: host tickets only — opened by a Lfeen Ride captain. Still type 'host'. */
  isFromDriver?: boolean;
  sourceName?: string | null;
}

/** BUG-4107: a client ticket's client id and phone as sent by the API, trimmed — blank strings
 * count as missing. Falls back to the given values (e.g. the list row) when the source lacks them. */
export function ticketClient(
  src: { clientUserId?: string | null; clientPhone?: string | null } | null | undefined,
  fallback?: { clientUserId?: string | null; clientPhone?: string | null } | null,
): { clientUserId: string | null; clientPhone: string | null } {
  const clientUserId = src?.clientUserId?.trim() || fallback?.clientUserId?.trim() || null;
  const clientPhone = src?.clientPhone?.trim() || fallback?.clientPhone?.trim() || null;
  return { clientUserId, clientPhone };
}

/** BUG-4107: the phone to show under a client's name — null when there is none, or when the name
 * already is that same number (a client with no name: the API sends the phone as the name).
 * Compares the digits, so 05… / +966… / 00966… forms of one number count as equal. */
export function clientPhoneUnlessName(name: string | null | undefined, phone: string | null | undefined): string | null {
  const p = phone?.trim();
  if (!p) return null;
  const n = name?.trim() ?? '';
  const digits = (v: string) => v.replace(/\D/g, '').replace(/^(00)?966|^0/, '');
  const nameIsSamePhone = /^[\s+\d()-]+$/.test(n) && digits(n) !== '' && digits(n) === digits(p);
  return nameIsSamePhone ? null : p;
}

/** BUG-4108: a ticket's account as sent by the API, trimmed — blank strings count as missing. */
export function ticketAccount(
  src: { accountId?: string | null; accountName?: string | null } | null | undefined,
): { accountId: string | null; accountName: string | null } {
  const accountId = src?.accountId?.trim() || null;
  const accountName = src?.accountName?.trim() || null;
  return { accountId, accountName };
}

/** Hours an assigned ticket may sit without the agent acting before anyone can reassign it. */
export const ASSIGN_DELAY_THRESHOLD_HOURS = 6;

export interface AssignableEmployee {
  userId: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  isActive: boolean;
  avatar?: string | null;
}

/** A deactivated employee can't sign in, so a complaint must never be assigned to them (BUG-2501).
 * Only an explicit `false` counts — a missing flag is treated as active. */
export function isInactiveEmployee(employee: Pick<AssignableEmployee, 'isActive'> | null | undefined): boolean {
  return employee?.isActive === false;
}

export interface AssignableEmployeePage {
  data: AssignableEmployee[];
  totalCount: number;
  page: number;
  totalPages: number;
}

export interface AssignTicketRequest {
  assignedAdminUserId: string;
}

export interface AssignClientTicketRequest {
  agentUserId: string;
}

/**
 * A complaint filed against an employee — GET /api/complaints/{id} (BUG-2813). Not a ticket:
 * its id never resolves on /api/tickets or /api/client-tickets.
 */
export interface EmployeeComplaintDetail {
  id: string;
  /** e.g. "MerchantHost". */
  complainantType: string;
  complainantName: string | null;
  complainantExternalId?: string | null;
  complainantContact?: string | null;
  accusedEmployeeUserId?: string | null;
  accusedEmployeeName: string | null;
  /** e.g. "Other". */
  reasonCategory: string;
  description?: string | null;
  /** e.g. "New". */
  status: string;
  /** e.g. "Normal". */
  priority?: string | null;
  assignedInvestigatorUserId?: string | null;
  assignedInvestigatorName?: string | null;
  resolutionSummary?: string | null;
  /** Internal notes — never shown to the complainant (BUG-4119). */
  notes?: EmployeeComplaintNote[] | null;
  /** Offset-aware ISO-8601. */
  createdAt: string;
}

/** An internal note on a complaint against an employee — GET /api/complaints/{id} notes[]. */
export interface EmployeeComplaintNote {
  id?: string | null;
  authorUserId?: string | null;
  authorName?: string | null;
  note: string;
  /** Offset-aware ISO-8601. */
  createdAt?: string | null;
}

/**
 * PATCH /api/complaints/{id}/status (Complaints.Manage). Leaving out resolutionSummary keeps
 * the stored one; it is required for Resolved and Dismissed (BUG-4119).
 */
export interface UpdateEmployeeComplaintStatusRequest {
  status: EmployeeComplaintStatus;
  resolutionSummary?: string;
}

/** API limit of a note and of the resolution summary (4001 characters → 400). */
export const EMPLOYEE_COMPLAINT_TEXT_MAX = 4000;

/** Statuses that close a complaint and need a resolution summary. */
export const EMPLOYEE_COMPLAINT_CLOSED_STATUSES: readonly EmployeeComplaintStatus[] = ['Resolved', 'Dismissed'];

/** A row of GET /api/complaints — same fields as the detail (the list may omit some). */
export type EmployeeComplaintListItem = EmployeeComplaintDetail;

export interface EmployeeComplaintListResponse {
  data: EmployeeComplaintListItem[];
  totalCount: number;
  page: number;
  totalPages: number;
}

export interface EmployeeComplaintQueryParams {
  page?: number;
  pageSize?: number;
  status?: string;
  reasonCategory?: string;
  complainantType?: string;
  accusedEmployeeUserId?: string;
}

export const EMPLOYEE_COMPLAINTS_PAGE_SIZE = 20;

/** The reasons a client or host picks when filing (EQAMATIK EmployeeComplaintReasonCategory). */
export const EMPLOYEE_COMPLAINT_REASONS = ['NoService', 'InappropriateManner', 'Dissatisfaction', 'Other'] as const;

/** The reason enum's numbers, for when the API sends the value instead of the name. */
const EMPLOYEE_COMPLAINT_REASON_BY_NUMBER: Record<string, string> = {
  '1': 'NoService', '2': 'InappropriateManner', '3': 'Dissatisfaction', '4': 'Other',
};

/** Reason as its enum name — accepts the name, its number, or the client app's old "Behavior". */
export function normalizeComplaintReason(value: string | number | null | undefined): string {
  const v = String(value ?? '').trim();
  if (!v) return '';
  if (EMPLOYEE_COMPLAINT_REASON_BY_NUMBER[v]) return EMPLOYEE_COMPLAINT_REASON_BY_NUMBER[v];
  const lower = v.toLowerCase();
  if (lower === 'behavior' || lower === 'behaviour') return 'InappropriateManner';
  return EMPLOYEE_COMPLAINT_REASONS.find(r => r.toLowerCase() === lower) ?? v;
}

/** The API's ComplaintStatus — anything else is rejected by GET /api/complaints?status= (400). */
export const EMPLOYEE_COMPLAINT_STATUSES = ['New', 'UnderReview', 'Resolved', 'Dismissed'] as const;

export type EmployeeComplaintStatus = typeof EMPLOYEE_COMPLAINT_STATUSES[number];

/** The status as the API's enum name, whatever its casing — null for anything unknown. */
export function normalizeEmployeeComplaintStatus(value: string | null | undefined): EmployeeComplaintStatus | null {
  const lower = String(value ?? '').trim().toLowerCase();
  return EMPLOYEE_COMPLAINT_STATUSES.find(s => s.toLowerCase() === lower) ?? null;
}

export const EMPLOYEE_COMPLAINANT_TYPES = ['Client', 'MerchantHost'] as const;
