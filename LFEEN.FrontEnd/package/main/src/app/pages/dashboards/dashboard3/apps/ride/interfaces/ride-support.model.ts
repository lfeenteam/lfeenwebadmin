import { RideTripDetail } from './ride-trips.model';

/**
 * TAS-3673: Lfeen Ride lost items and complaints after a trip, for the admin (relay
 * api/admin/ride/support-cases, TAS-3670). View = RideSupport.View (list, details, the trip's chat);
 * take / resolve = RideSupport.Manage.
 *
 * TAS-3818: each case has a conversation between support and its reporter (…/{caseId}/messages,
 * /photos, /messages/{id}/photo). Reading = RideSupport.View; replying = RideSupport.Manage.
 */

/** open = waiting for the team · in_review = someone took it · resolved = closed. */
export type RideSupportStatus = 'open' | 'in_review' | 'resolved';

/** The list's `status` filter. active = open + in_review. The page opens on `all` (the server still puts open first). */
export type RideSupportFilter = 'active' | 'open' | 'in_review' | 'resolved' | 'all';
export const RIDE_SUPPORT_FILTERS: readonly RideSupportFilter[] = ['all', 'active', 'open', 'in_review', 'resolved'];
export const RIDE_SUPPORT_DEFAULT_FILTER: RideSupportFilter = 'all';

/** The list's `kind` filter. */
export type RideSupportKindFilter = 'all' | 'lost_item' | 'complaint';
export const RIDE_SUPPORT_KINDS: readonly RideSupportKindFilter[] = ['all', 'lost_item', 'complaint'];

/** The outcomes each kind accepts (the details also send them in `outcomes`). */
export const RIDE_SUPPORT_OUTCOMES: Record<string, readonly string[]> = {
  lost_item: ['returned', 'not_found', 'not_needed', 'other'],
  complaint: ['action_taken', 'no_action', 'withdrawn', 'other'],
};

export const RIDE_SUPPORT_RULES = {
  /** The close note is required, up to 1000 characters. */
  noteMax: 1000,
  pageSize: 20,
  /** TAS-3818: a reply's text, up to 1000 characters. */
  messageMax: 1000,
  /** TAS-3818: a reply's photo: an image of 5 MB at most. */
  photoMaxBytes: 5 * 1024 * 1024,
  /** TAS-3818: the case's conversation re-reads itself this often while visible (no live event). */
  threadRefreshMs: 30_000,
} as const;

export interface RideSupportCase {
  caseId: string;
  tripId: string;
  /** lost_item | complaint */
  kind: string;
  /** rider | driver */
  reporterRole: string;
  reporterName: string;
  captainName: string;
  categoryKey: string | null;
  categoryText: string | null;
  description: string;
  statusKey: RideSupportStatus;
  statusText: string | null;
  openedAtUtc: string | null;
  chatOpen: boolean;
  chatOpenUntilUtc: string | null;
  /** The captain's answer to a rider's lost item: found | not_found | null. */
  answerKey: string | null;
  answeredAtUtc: string | null;
  takenBy: string | null;
  takenAtUtc: string | null;
  resolvedBy: string | null;
  resolvedAtUtc: string | null;
  outcomeKey: string | null;
  outcomeText: string | null;
  /**
   * TAS-3818: the case's conversation with its reporter. awaitingSupportReply = the reporter wrote
   * last and the case is open; it clears when support replies or the case closes, not on reading.
   * An older relay sends none of these: 0 / null / false.
   */
  messagesCount: number;
  lastMessageAtUtc: string | null;
  /** reporter | support | null */
  lastMessageSenderKey: string | null;
  awaitingSupportReply: boolean;
  unansweredMessagesCount: number;
  awaitingReplySinceUtc: string | null;
}

/** Counted over every case, whatever the filter. */
export interface RideSupportCounts {
  open: number;
  inReview: number;
  openLostItems: number;
  openComplaints: number;
  oldestOpenAtUtc: string | null;
  /** TAS-3818: open cases waiting for a support reply; null when the relay doesn't send it (older relay). */
  awaitingReply: number | null;
}

/** TAS-3818: who wrote a message in a case's conversation. */
export type RideSupportSender = 'reporter' | 'support';

/** TAS-3818: one message in a case's conversation (text, a photo, or both). */
export interface RideSupportMessage {
  messageId: string;
  senderKey: RideSupportSender;
  /** The employee's name on a support message (shown to admins only); null on the reporter's. */
  senderName: string | null;
  text: string | null;
  hasPhoto: boolean;
  sentAtUtc: string | null;
}

/** TAS-3818: a case's conversation, oldest first. canSend = false once the case is closed. */
export interface RideSupportThread {
  caseId: string;
  canSend: boolean;
  messages: RideSupportMessage[];
}

export interface RideSupportPage {
  items: RideSupportCase[];
  counts: RideSupportCounts;
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface RideSupportDetail {
  supportCase: RideSupportCase;
  /** The team's internal note (never sent to the apps). */
  resolutionNote: string | null;
  canTake: boolean;
  canResolve: boolean;
  /** The outcomes this case's kind accepts. */
  outcomes: string[];
  /** The trip as the trips page reads it (TAS-3596); null when the relay sends none. */
  trip: RideTripDetail | null;
}
