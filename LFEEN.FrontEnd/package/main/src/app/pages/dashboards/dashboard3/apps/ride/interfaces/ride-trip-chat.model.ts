/**
 * TAS-3664: the rider ↔ captain chat of a Lfeen Ride trip and the reports on its messages, for the
 * admin (relay lfeenAdminAPI api/admin/ride/…, TAS-3662). View = RideTrips.View (chat, photo,
 * reports); review = RideTrips.Manage. The admin only reads: the chat shows only for a trip that has
 * a message report or an SOS (any other answers 403 TRIP_CHAT_ADMIN_NOT_ALLOWED).
 */

/** rider | driver */
export type RideChatRole = 'rider' | 'driver';

/** text | quick_reply | photo */
export type RideChatKind = 'text' | 'quick_reply' | 'photo';

export interface RideChatMessage {
  messageId: string;
  senderRole: RideChatRole;
  kind: RideChatKind;
  /** The text; for a quick reply, its words in the request's language. */
  text: string | null;
  quickReplyKey: string | null;
  hasPhoto: boolean;
  /** Ride's own path; the page reads the photo through the relay instead. */
  photoPath: string | null;
  sentAtUtc: string | null;
  readAtUtc: string | null;
  /** > 0: someone reported this message. */
  reportsCount: number;
}

/** One per captain who held the trip (a captain who cancelled leaves a second one). */
export interface RideChatConversation {
  driverId: string;
  messages: RideChatMessage[];
}

export interface RideTripChat {
  tripId: string;
  openReports: number;
  hasSafetyIncident: boolean;
  conversations: RideChatConversation[];
}

export type RideChatReportStatus = 'open' | 'reviewed';

/** The reports list's `status` filter. open = the default (oldest first); reviewed = newest first. */
export type RideChatReportFilter = 'open' | 'reviewed' | 'all';
export const RIDE_CHAT_REPORT_FILTERS: readonly RideChatReportFilter[] = ['open', 'reviewed', 'all'];

/** The reasons a rider or captain can pick (reasonText comes ready in the request's language). */
export const RIDE_CHAT_REASONS = ['abusive', 'harassment', 'spam', 'other'] as const;

export const RIDE_CHAT_RULES = {
  /** The review note is optional, up to 500 characters (TRIP_CHAT_REPORT_NOTE_TOO_LONG). */
  noteMax: 500,
  pageSize: 20,
} as const;

export interface RideChatReport {
  reportId: string;
  tripId: string;
  messageId: string;
  reasonKey: string;
  reasonText: string | null;
  /** What the reporter wrote. */
  note: string | null;
  reporterRole: RideChatRole;
  reportedAtUtc: string | null;
  statusKey: RideChatReportStatus;
  reviewedAtUtc: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  messageSenderRole: RideChatRole;
  messageKind: RideChatKind;
  messageText: string | null;
  messageQuickReplyKey: string | null;
  messageSentAtUtc: string | null;
}

/** Counted over every report, whatever the filter (counts.open = the tab's badge). */
export interface RideChatReportCounts {
  open: number;
  reviewed: number;
}

export interface RideChatReportsPage {
  items: RideChatReport[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: RideChatReportCounts;
}

export interface RideChatReportsQuery {
  status: RideChatReportFilter;
  page: number;
  pageSize: number;
}
