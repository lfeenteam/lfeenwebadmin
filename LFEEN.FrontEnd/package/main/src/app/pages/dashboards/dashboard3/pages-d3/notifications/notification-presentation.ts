import {
  AdminNotification,
  NotificationCategory,
  NotificationSeverity,
} from '../../interfaces/admin-notification.model';
import { appLocale } from 'src/app/utils/locale-format.util';

interface TypePresentation {
  category: Exclude<NotificationCategory, 'all'>;
  icon: string;
  severity: NotificationSeverity;
}

// Frontend-owned display catalog. Types missing here (future backend additions)
// fall back to DEFAULT_PRESENTATION and only show under the "all" tab.
const TYPE_PRESENTATION: Record<string, TypePresentation> = {
  ComplaintCreated:              { category: 'complaints', icon: 'message-report',   severity: 'error' },
  // The admin was made investigator of a complaint against an employee (referenceType Complaint) — BUG-4119.
  ComplaintAssignedToYou:        { category: 'complaints', icon: 'user-search',      severity: 'warning' },
  BookingIssueReported:          { category: 'complaints', icon: 'calendar-event',   severity: 'error' },
  PropertyReviewRequested:       { category: 'reviews',    icon: 'building',         severity: 'warning' },
  UnitReviewRequested:           { category: 'reviews',    icon: 'home',             severity: 'warning' },
  MerchantRegistrationRequested: { category: 'reviews',    icon: 'user-plus',        severity: 'warning' },
  SupportTicketCreated:          { category: 'inquiries',  icon: 'headset',          severity: 'info' },
  // A merchant (HostApp) or captain (DriverApp) replied on their support ticket (referenceType
  // SupportTicket) — BUG-3271. The item carries no source, so its label stays neutral (BUG-4767).
  SupportTicketReplied:          { category: 'inquiries',  icon: 'message-reply',    severity: 'info' },
  ClientInquiryCreated:         { category: 'inquiries',  icon: 'message-question', severity: 'info' },
  ContactUsRequestCreated:       { category: 'inquiries',  icon: 'mail',             severity: 'info' },
  SubscriptionOrderCreated:      { category: 'finance',    icon: 'receipt',          severity: 'info' },
  SettlementFailed:              { category: 'finance',    icon: 'alert-triangle',   severity: 'error' },
  SettlementRequiresReview:      { category: 'finance',    icon: 'clipboard-check',  severity: 'warning' },
  PaymentIssueReported:          { category: 'finance',    icon: 'credit-card',      severity: 'error' },
  RefundRequested:               { category: 'finance',    icon: 'receipt-refund',   severity: 'warning' },
  // A settlement cycle closed with the merchant owing the platform: refunds made after
  // settlement exceed what they are owed (BUG-1482 / BUG-2312).
  MerchantSettlementDebt:        { category: 'finance',    icon: 'cash-off',         severity: 'error' },
  // Severity isn't a backend field yet, so a SystemAlert is not assumed to be an error.
  SystemAlert:                   { category: 'system',     icon: 'alert-circle',     severity: 'neutral' },
  // A demo host asked for a real account (name, bookings, payments and interest in the text).
  DemoActivationRequested:       { category: 'reviews',    icon: 'user-star',        severity: 'warning' },
  // A demo link was opened for the first time: its account was created and the trial started.
  DemoSignupOpened:              { category: 'reviews',    icon: 'link',             severity: 'info' },
  // Superseded by DemoSignupOpened (the API no longer sends it) — kept so notifications
  // already stored with this type still render under Reviews (BUG-2876).
  DemoSignupCompleted:           { category: 'reviews',    icon: 'user-plus',        severity: 'info' },
  // A host sent their old system's file and the request awaits the team (referenceType
  // DataMigrationRequest, TAS-3894) — same icon as «طلبات نقل البيانات» in the menu (BUG-5127).
  DataMigrationRequestOpened:    { category: 'reviews',    icon: 'file-import',      severity: 'warning' },
};

// Types with their own look that belong to no tab, so no tab's server filter changes (they show
// under "all"). A rider or captain pressed SOS on a Lfeen Ride trip — TAS-3659.
const UNTABBED_PRESENTATION: Record<string, Omit<TypePresentation, 'category'>> = {
  RideSosReported: { icon: 'shield-exclamation', severity: 'error' },
  // A rider reported the car or captain didn't match the app (TAS-3734); the text says when it
  // suspended the captain.
  RideTripMismatchReported: { icon: 'car', severity: 'warning' },
  // Lfeen Ride support notifications (TAS-3732, BUG-5126): a captain disputed a trip rating, a
  // support case was opened or got a reply, a trip-chat message was reported.
  RideRatingDisputeOpened: { icon: 'scale', severity: 'warning' },
  RideSupportCaseOpened: { icon: 'headset', severity: 'info' },
  RideSupportCaseReplied: { icon: 'message-reply', severity: 'info' },
  RideChatReportOpened: { icon: 'message-exclamation', severity: 'warning' },
  // TAS-4090: a rider asked for a trip refund, or an approved refund above the support limit waits
  // for a second admin.
  RideRefundRequested: { icon: 'receipt-refund', severity: 'info' },
  RideRefundAwaitingApproval: { icon: 'receipt-refund', severity: 'warning' },
};

const DEFAULT_PRESENTATION = { icon: 'bell', severity: 'neutral' as NotificationSeverity };

export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  'all', 'complaints', 'reviews', 'inquiries', 'finance', 'system',
];

/** BUG-4517: the tab in ?tab=; missing or unknown values open «الكل». */
export function categoryFromQuery(value: string | null): NotificationCategory {
  return NOTIFICATION_CATEGORIES.find(c => c === value) ?? 'all';
}

export function categoryOf(type: string): NotificationCategory | null {
  return TYPE_PRESENTATION[type]?.category ?? null;
}

/** Every known type grouped under a tab — the server filter that tab requests. */
export function typesOf(category: Exclude<NotificationCategory, 'all'>): string[] {
  return Object.keys(TYPE_PRESENTATION).filter(type => TYPE_PRESENTATION[type].category === category);
}

export function iconOf(type: string): string {
  return TYPE_PRESENTATION[type]?.icon ?? UNTABBED_PRESENTATION[type]?.icon ?? DEFAULT_PRESENTATION.icon;
}

export function severityOf(type: string): NotificationSeverity {
  return TYPE_PRESENTATION[type]?.severity ?? UNTABBED_PRESENTATION[type]?.severity ?? DEFAULT_PRESENTATION.severity;
}

export function isKnownType(type: string): boolean {
  return type in TYPE_PRESENTATION;
}

/** Where a notification leads: route segments relative to /:lang/d3, plus optional query params. */
export interface NotificationDestination {
  commands: string[];
  queryParams?: Record<string, string>;
}

// Reference types without a matching admin screen (e.g. Payment) stay on the
// notifications page.
const REFERENCE_ROUTES: Record<string, (id: string) => NotificationDestination> = {
  // ComplaintCreated / ComplaintAssignedToYou: referenceId is a complaint against an employee (GET /api/complaints/{id}),
  // not a ticket — it has its own page; complaints/:id only loads tickets (BUG-2813).
  Complaint:         id => ({ commands: ['complaints', 'employee', id] }),
  // SupportTicketCreated: referenceId is the merchant ticket's externalId, which the
  // complaints/:id detail page loads directly (GET /api/tickets/{externalId}).
  SupportTicket:     id => ({ commands: ['complaints', id] }),
  // ClientInquiryCreated: referenceId is the support session's externalId, which is also the
  // client ticket's externalId (GET /api/client-tickets/{id}). Opened through the list's
  // openTicket deep link, which needs only view access — complaints/:id/assign is write-only
  // (BUG-3271).
  ClientSupportSession: id => ({
    commands: ['complaints'],
    queryParams: { tab: 'customers', type: 'customer', openTicket: id },
  }),
  // Property and Unit notifications carry the GUID (externalId), but the review pages and
  // their section/decision endpoints work with the numeric id, so NotificationsComponent
  // resolves the GUID first (see REFERENCE_RESOLVED_TYPES). These lists are only the
  // fallback for when that lookup fails (e.g. the listing was deleted).
  Property:          () => ({ commands: ['buildings'] }),
  Unit:              () => ({ commands: ['units'], queryParams: { tab: 'pendingChanges' } }),
  Account:           id => ({ commands: ['account-management', 'review', id] }),
  // Opens the list with this request's details drawer open.
  ContactUsRequest:  id => ({ commands: ['contact-us'], queryParams: { id } }),
  SubscriptionOrder: () => ({ commands: ['subscriptions', 'requests'] }),
  Settlement:        () => ({ commands: ['settlements'] }),
  // MerchantSettlementDebt: referenceId = the merchant's accountId — opens the
  // "Merchant debts" tab of Settlements filtered on that merchant.
  MerchantSettlement: id => ({ commands: ['settlements'], queryParams: { tab: 'debts', accountId: id } }),
  // referenceId = the booking's id — opens the bookings list with that booking's details
  // drawer open, through the same ?booking= the header search uses (TAS-2999, BUG-3987).
  Booking:           id => ({ commands: ['bookings'], queryParams: { booking: id } }),
  // Opens the activation-requests tab with this request open (no single-request endpoint).
  DemoActivationRequest: id => ({ commands: ['demo-accounts', 'activation-requests', id] }),
  // referenceId = the demo account's id (DemoSignupOpened) — its page has new PIN / extend / stop.
  DemoInvitation:        id => ({ commands: ['demo-accounts', id] }),
  // RideSosReported: referenceId = the SOS report's id — its page in Lfeen Ride (TAS-3659).
  RideSafetyIncident:    id => ({ commands: ['ride', 'sos', id] }),
  // RideTripMismatchReported: referenceId = the report's id. There is no single-report endpoint, so
  // it opens the mismatch tab with that report marked (TAS-3734).
  TripMismatchReport:    id => ({ commands: ['ride', 'support'], queryParams: { tab: 'mismatch', report: id } }),
  // RideRatingDisputeOpened: referenceId = the dispute's id — its page in Lfeen Ride (TAS-3732, BUG-5126).
  TripRatingDispute:     id => ({ commands: ['ride', 'support', 'disputes', id] }),
  // RideSupportCaseOpened / RideSupportCaseReplied: referenceId = the case id — its page (BUG-5126).
  TripSupportCase:       id => ({ commands: ['ride', 'support', id] }),
  // RideChatReportOpened: the reports tab has no single-report route, so it opens the list, which
  // shows open reports by default (BUG-5126).
  TripChatReport:        () => ({ commands: ['ride', 'trips', 'reports'] }),
  // RideRefundRequested / RideRefundAwaitingApproval: referenceId = the refund's id — its page (TAS-4090).
  TripRefund:            id => ({ commands: ['ride', 'support', 'refunds', id] }),
  // DataMigrationRequestOpened: referenceId = the request's id — its detail page (TAS-3900, BUG-5127).
  DataMigrationRequest:  id => ({ commands: ['data-migration-requests', id] }),
};

/** Reference types whose GUID must be looked up to reach the item itself. */
export const REFERENCE_RESOLVED_TYPES = new Set(['Property', 'Unit']);

export function routeFor(item: AdminNotification): NotificationDestination | null {
  if (!item.referenceId || !item.referenceType) return null;
  const build = REFERENCE_ROUTES[item.referenceType];
  return build ? build(item.referenceId) : null;
}

/**
 * Unit review page for a unit loaded by its GUID. A unit with nothing but its first
 * submission pending ('Pending') is a new unit; anything else under review is a change
 * request. The review page reads ?tab= for its header badge, like the unit lists pass it.
 */
export function unitReviewDestination(unit: { propertyId: number; unitId: number; overallStatus?: string | null }): NotificationDestination {
  const tab = unit.overallStatus?.trim() === 'Pending' ? 'new' : 'pendingChanges';
  return { commands: ['unit-review', String(unit.propertyId), String(unit.unitId)], queryParams: { tab } };
}

const DAY_MS = 24 * 3600 * 1000;

// Days are counted on the Riyadh calendar, like the dashboard's period filters,
// so the result doesn't depend on the viewer's machine timezone.
const RIYADH_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Whole days since the epoch for the Riyadh calendar date that contains `time`. */
function riyadhDayNumber(time: number): number {
  const [year, month, day] = RIYADH_DATE.format(time).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

/**
 * "Yesterday" means the previous calendar day, not 24–47 hours ago (BUG-2656):
 * a notice from yesterday 11 pm reads «أمس» this morning, and one from two
 * calendar days back reads «قبل يومين» even if only 39 hours have passed.
 * Within today it falls back to hours and minutes.
 * createdAt is offset-aware ISO-8601 — parse it as-is, never strip the offset.
 */
export function relativeTime(iso: string, lang: string, now = Date.now()): string {
  const locale = appLocale(lang === 'ar' ? 'ar' : 'en');
  const auto = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  // 'always' past yesterday: 'auto' would turn -2 days into «أول أمس» and -1 week into "last week".
  const always = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });

  const created = new Date(iso).getTime();
  if (Number.isNaN(created)) return auto.format(0, 'minute');

  // A timestamp slightly ahead of the local clock counts as today/now, never "tomorrow".
  const days = Math.max(0, riyadhDayNumber(now) - riyadhDayNumber(created));

  if (days === 0) {
    const seconds = Math.max(0, Math.round((now - created) / 1000));
    if (seconds >= 3600) return auto.format(-Math.trunc(seconds / 3600), 'hour');
    if (seconds >= 60) return auto.format(-Math.trunc(seconds / 60), 'minute');
    return auto.format(0, 'minute');
  }
  if (days === 1) return auto.format(-1, 'day');
  if (days < 7) return always.format(-days, 'day');
  if (days < 30) return always.format(-Math.trunc(days / 7), 'week');
  if (days < 365) return always.format(-Math.trunc(days / 30), 'month');
  return always.format(-Math.trunc(days / 365), 'year');
}
