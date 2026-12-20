import { Params } from '@angular/router';
import { AdminAuditStatus, AdminOperationAuditItem } from '../../../../interfaces/operation-audit.model';
import { appLocale } from 'src/app/utils/locale-format.util';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';

const ACTION_ICONS: Record<string, string> = {
  UserRoleAssigned: 'shield-plus',
  UserRoleRemoved: 'shield-minus',
  EmployeeEnrolled: 'user-plus',
  EmployeeActivated: 'user-check',
  EmployeeDeactivated: 'user-off',
  EmployeeDeleted: 'user-x',
  BookingCancelled: 'calendar-x',
  BookingUnitChanged: 'arrows-exchange',
  SettlementExecuted: 'cash',
  SettlementHeld: 'player-pause',
  SettlementFailed: 'alert-triangle',
  SettlementRetried: 'refresh',
  SubscriptionOrderApproved: 'circle-check',
  SubscriptionOrderRejected: 'circle-x',
  WalletBalanceAdjusted: 'wallet',
  WalletLedgerEntryUpdated: 'receipt',
  UnitBanned: 'ban',
  UnitUnbanned: 'lock-open',
  UnitApproved: 'home-check',
  UnitRejected: 'home-x',
  UnitBanReasonUpdated: 'pencil',
  PropertyBanned: 'ban',
  PropertyUnbanned: 'lock-open',
  PropertyApproved: 'circle-check',
  PropertyRejected: 'circle-x',
  PropertyBanReasonUpdated: 'pencil',
  ComplaintCreated: 'message-report',
  ComplaintAssigned: 'user-share',
  ComplaintStatusUpdated: 'progress-check',
  ComplaintNoteAdded: 'note',
  ClientTicketAssigned: 'user-share',
  ClientTicketClaimed: 'hand-grab',
  ClientTicketMessageSent: 'message-reply',
  ClientTicketPriorityUpdated: 'flag',
  ClientTicketStatusUpdated: 'progress-check',
  TicketReplyAdded: 'message-reply',
  TicketAssigned: 'user-share',
  TicketPriorityUpdated: 'flag',
  TicketStatusUpdated: 'progress-check',
  PlatformOfferCreated: 'discount',
  PlatformOfferUpdated: 'edit',
  PlatformOfferActivated: 'player-play',
  PlatformOfferDeactivated: 'player-pause',
  PlatformOfferDeleted: 'trash',
  PlatformOfferExclusionPeriodAdded: 'calendar-off',
  PlatformOfferExclusionPeriodDeleted: 'calendar-minus',
  PlatformOfferTermAdded: 'file-plus',
  PlatformOfferTermDeleted: 'file-minus',
  PlatformOfferUnitAdded: 'home-plus',
  PlatformOfferUnitDeleted: 'home-minus',
  PlatformOfferMessageUpserted: 'message',
  PlatformOfferMessageDeleted: 'message-off',
  IvrCallScriptCreated: 'phone-plus',
  IvrCallScriptUpdated: 'phone-call',
  ClientFaqCreated: 'help',
  ClientFaqUpdated: 'edit',
  ClientFaqActivated: 'eye',
  ClientFaqDeactivated: 'eye-off',
  ClientFaqDeleted: 'trash',
  ReviewRewardSettingsUpdated: 'gift',
  PlatformGeneralSettingsUpdated: 'settings',
  PlatformNotificationSettingsUpdated: 'bell-cog',
  DemoAccountCreated: 'user-plus',
  DemoAccountDisabled: 'user-off',
  DemoAccountExtended: 'calendar-plus',
  DemoAccountPinReset: 'key',
  DemoAccountUnlocked: 'lock-open',
  DemoAttachmentsUploaded: 'paperclip',
  DemoInvitationResent: 'send',
  AppMaintenanceChanged: 'tool',
  AppReleaseConfigUpdated: 'rocket',
  AppThemeApproved: 'palette',
  AppThemeDeleted: 'trash',
  AccountProfileChangeApproved: 'user-check',
  AccountProfileChangeRejected: 'user-x',
  BookingReviewReportApproved: 'circle-check',
  BookingReviewReportRejected: 'circle-x',
  AgreementDraftCreated: 'file-text'
};

// Unknown (future) action codes get a neutral icon.
export function auditActionIcon(actionCode: string): string {
  return ACTION_ICONS[actionCode] ?? 'activity';
}

// Not "completed": the global todo styles strike that class through.
export type AuditStatusClass = 'succeeded' | 'failed' | 'user-error' | 'denied';

export function auditStatusClass(status: AdminAuditStatus): AuditStatusClass {
  if (status === 'Succeeded') return 'succeeded';
  if (status === 'Denied') return 'denied';
  if (status === 'UserError') return 'user-error';
  return 'failed';
}

export function auditStatusKey(status: AdminAuditStatus): string {
  return `d3.teamManagement.opsLog.status.${status}`;
}

export function auditDepartmentName(item: AdminOperationAuditItem): string | null {
  return item.affectedDepartmentName ?? item.actorDepartments[0]?.name ?? null;
}

export function auditInitials(name: string): string {
  return nameInitials(name, { fallback: '', singleWord: 1, upper: false });
}

export function formatAuditDate(value: string, lang: string): { date: string; time: string } {
  const d = new Date(value);
  if (isNaN(d.getTime())) return { date: value, time: '' };

  const locale = appLocale(lang);
  return {
    date: d.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' }),
    time: d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  };
}

/** Strips the IPv4-mapped IPv6 prefix (::ffff:1.2.3.4 → 1.2.3.4). */
export function formatAuditIp(ip: string | null): string | null {
  return ip ? ip.replace(/^::ffff:/i, '') : null;
}

/** Short, human summary of a user agent, e.g. "Chrome 154 · Android 16". */
export function summarizeUserAgent(ua: string | null): string | null {
  if (!ua) return null;

  const browser =
    match(ua, /Edg\/(\d+)/, 'Edge') ??
    match(ua, /OPR\/(\d+)/, 'Opera') ??
    match(ua, /Firefox\/(\d+)/, 'Firefox') ??
    match(ua, /Chrome\/(\d+)/, 'Chrome') ??
    match(ua, /Version\/(\d+).*Safari/, 'Safari') ??
    match(ua, /PostmanRuntime\/(\d+)/, 'Postman');

  const os =
    match(ua, /Android (\d+)/, 'Android') ??
    match(ua, /iPhone OS (\d+)/, 'iOS') ??
    match(ua, /Windows NT (\d+)/, 'Windows') ??
    (/Mac OS X/.test(ua) ? 'macOS' : null) ??
    (/Linux/.test(ua) ? 'Linux' : null);

  const parts = [browser, os].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

function match(ua: string, re: RegExp, name: string): string | null {
  const m = ua.match(re);
  return m ? `${name} ${m[1]}` : null;
}

/** transferredAmount → "Transferred amount" (fallback for metadata keys without a translation). */
export function humanizeKey(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface AuditEntityRoute {
  /** Path segments relative to /:lang/d3. */
  path: string[];
  queryParams?: Params;
}

/** An all-zero GUID: the API logs it when the entity's real id wasn't known (BUG-4003). */
const EMPTY_GUID = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;

/**
 * Maps an audited entity to a page in this admin app.
 * Entities with a per-entity page open it when the id is known (create actions
 * have no id yet); the others open their list page.
 * Returns null when there is nowhere sensible to go — including an all-zero entity id,
 * which points at no real item, so the "open related page" button is hidden.
 */
export function auditEntityRoute(item: AdminOperationAuditItem): AuditEntityRoute | null {
  const rawId = item.entityId?.trim() || null;
  if (rawId && EMPTY_GUID.test(rawId)) return null;

  const routes: Record<string, (id: string | null) => AuditEntityRoute | null> = {
    MerchantAccount: id => (id ? { path: ['wallet', id] } : null),
    // Same deep links the header search and the notifications use: each page opens
    // that item's details over its list (BUG-3987, TAS-2999).
    Booking: id => (id ? { path: ['bookings'], queryParams: { booking: id } } : { path: ['bookings'] }),
    Settlement: id => (id ? { path: ['settlements'], queryParams: { settlementId: id } } : { path: ['settlements'] }),
    SubscriptionOrder: id =>
      id ? { path: ['subscriptions', 'requests'], queryParams: { id } } : { path: ['subscriptions', 'requests'] },
    // Unit review pages also need the building id, which the audit row doesn't carry.
    Unit: () => ({ path: ['units'] }),
    Property: () => ({ path: ['buildings'] }),
    // A complaint against an employee — its own page, not a ticket (BUG-2813).
    Complaint: id => ({ path: id ? ['complaints', 'employee', id] : ['complaints'] }),
    // Ticket ids are TicketExternalId strings, which is what the complaints pages take.
    Ticket: id => ({ path: id ? ['complaints', id] : ['complaints'] }),
    ClientTicket: id => ({
      path: ['complaints'],
      queryParams: id ? { tab: 'customers', type: 'customer', openTicket: id } : { tab: 'customers' }
    }),
    PlatformOffer: id => ({ path: id ? ['platform-offers', id] : ['platform-offers'] }),
    IvrCallScript: () => ({ path: ['call-scripts'] }),
    ClientFaq: () => ({ path: ['client-faq'] })
  };

  return routes[item.entityType]?.(rawId) ?? null;
}
