// Guest review moderation — admin queue of reported BookingReview comments.
// GET api/bookings/reviews/reports returns a bare array (no { data } envelope);
// approve/reject return a bare `true`.

/** Which of the review's three independent comments a report targets. Sent/received as-is. */
export type ReviewTargetField = 'Unit' | 'Host' | 'App';

/** One queue row = one reported comment (grouped server-side, never one row per report). */
export interface ReviewReportItem {
  bookingReviewId: number;
  reviewExternalId: string;
  targetField: ReviewTargetField;
  /**
   * The real text, even when already auto-hidden from the public. '' when the section has only
   * an image (BUG-4179) — a report targets the whole section: its comment and its image.
   */
  commentText: string;
  /**
   * The section's image, returned even while hidden (BUG-4179); null/absent when it has none.
   * With an image the blocked word is optional on approve; a text-only section still needs one.
   */
  imageUrl?: string | null;
  reportCount: number;
  /** true once the auto-hide threshold (5) was reached — the comment is hidden publicly. */
  isHighPriority: boolean;
  /** Optional reporter reasons in report order; may repeat and may be shorter than reportCount. */
  reasons: string[];
  firstReportedAt: string;
  lastReportedAt: string;
}

export interface ApproveReviewReportRequest {
  blockedWord: string;
}

/**
 * One active blocklist entry — GET api/bookings/reviews/blocked-words, newest first.
 * DELETE api/bookings/reviews/blocked-words/{id} unblocks it (soft, idempotent); an id that is
 * already gone answers BOOKING_REVIEW_BLOCKED_WORD_NOT_FOUND (see isReviewReportGone).
 */
export interface BlockedWordItem {
  id: number;
  /** As the admin typed it — the API matches on its normalized form. */
  word: string;
  addedAtUtc: string;
  /** The report it was blocked from; null for words added another way. */
  sourceReportId: number | null;
}

/** Bookings.* permissions, lower-cased like the rest of the login permission checks. */
export const BOOKING_REVIEW_PERMISSIONS = {
  /** GET /reviews/reports */
  view: 'bookings.view',
  /** approve / reject */
  moderate: 'bookings.update',
} as const;

/**
 * Enforced only once the login response carries Bookings.* permissions — it doesn't yet
 * on every environment. Until then nothing is hidden here; the API still answers 403.
 */
export function hasBookingPermission(permissions: string[], permission: string): boolean {
  const lower = permissions.map(p => p.toLowerCase());
  if (!lower.some(p => p.startsWith('bookings.'))) return true;
  return lower.includes(permission);
}

export const REVIEW_TARGET_FIELD_LABEL_KEY: Record<ReviewTargetField, string> = {
  Unit: 'd3.bookings.reviewReports.target.unit',
  Host: 'd3.bookings.reviewReports.target.host',
  App:  'd3.bookings.reviewReports.target.app',
};

export const REVIEW_TARGET_FIELD_ICON: Record<ReviewTargetField, string> = {
  Unit: 'home',
  Host: 'user',
  App:  'device-mobile',
};

/**
 * Two error shapes reach the client: a proxied business-rule rejection
 * ({ errorCode, message }) and the proxy's own request validation
 * ({ errors: [{ field, message }] }). Branch on errorCode, never on message.
 */
export function reviewReportErrorCode(err: any): string | null {
  return typeof err?.error?.errorCode === 'string' ? err.error.errorCode : null;
}

/**
 * BOOKING_REVIEW_REPORT_NOT_FOUND (already actioned elsewhere) or BOOKING_REVIEW_NOT_FOUND:
 * either way the queue row is stale and should just be dropped.
 */
export function isReviewReportGone(err: any): boolean {
  return reviewReportErrorCode(err)?.endsWith('_NOT_FOUND') ?? false;
}

/** A displayable message from either error shape, or null to fall back to a generic toast. */
export function reviewReportErrorMessage(err: any): string | null {
  const body = err?.error;
  const first = Array.isArray(body?.errors) ? body.errors.find((e: any) => e?.message)?.message : null;
  return first || (typeof body?.message === 'string' && body.message.trim() ? body.message : null);
}

// ── Blocked word — mirrors the API's ReviewTextNormalizer / BookingReviewModerationRules ──
// Keep these in step with the backend: the dialog must never accept a word the API rejects.

/**
 * Minimum normalized length the API accepts (BookingReviewModerationRules.MinBlockedWordLength).
 * 3, not 2: the blocklist matches as a substring, so a fragment like «ال» would reject almost
 * every Arabic comment.
 */
export const MIN_BLOCKED_WORD_LENGTH = 3;

// Tashkeel (U+064B–U+0652), tatweel, superscript alef — dropped.
const REVIEW_TEXT_DROPPED = /[ً-ْـٰ]/;
// Separators inserted to dodge the filter ("k.l.b", "k l b") — dropped, not collapsed.
const REVIEW_TEXT_SEPARATOR = /[\s.\-_*]/;
const REVIEW_TEXT_LETTERS: Record<string, string> = {
  'أ': 'ا', // أ → ا
  'إ': 'ا', // إ → ا
  'آ': 'ا', // آ → ا
  'ٱ': 'ا', // ٱ → ا
  'ة': 'ه', // ة → ه
  'ى': 'ي', // ى → ي
  'ؤ': 'و', // ؤ → و
  'ئ': 'ي', // ئ → ي
};

/** One UTF-16 unit of review text in comparable form ('' when the API drops it). */
export function normalizeReviewChar(ch: string): string {
  if (REVIEW_TEXT_DROPPED.test(ch)) return '';
  const mapped = REVIEW_TEXT_LETTERS[ch] ?? ch.toLowerCase();
  return REVIEW_TEXT_SEPARATOR.test(mapped) ? '' : mapped;
}

/** Same output as the API's ReviewTextNormalizer.Normalize, so matching is a plain substring check. */
export function normalizeReviewText(text: string | null | undefined): string {
  if (!text?.trim()) return '';
  let out = '';
  for (let i = 0; i < text.length; i++) out += normalizeReviewChar(text[i]);
  return out;
}

/** Why a word can't be blocked — also the key under approveDialog.errors. */
export type BlockedWordError = 'required' | 'tooShort' | 'notInComment';

/** API rejections of the blocked word, shown under the field instead of a toast. */
export const BLOCKED_WORD_ERROR_BY_CODE: Record<string, BlockedWordError> = {
  BOOKING_REVIEW_REPORT_BLOCKED_WORD_REQUIRED: 'required',
  BOOKING_REVIEW_REPORT_BLOCKED_WORD_TOO_SHORT: 'tooShort',
  BOOKING_REVIEW_REPORT_BLOCKED_WORD_NOT_IN_COMMENT: 'notInComment',
};

/** The section's image URL, or null when it has none (absent, null or blank). */
export function reviewReportImageUrl(item: Pick<ReviewReportItem, 'imageUrl'>): string | null {
  const url = typeof item?.imageUrl === 'string' ? item.imageUrl.trim() : '';
  return url || null;
}

/** Whether the section has comment text to show ('' / whitespace for an image-only section). */
export function hasReviewReportComment(item: Pick<ReviewReportItem, 'commentText'>): boolean {
  return !!item?.commentText?.trim();
}

export function reviewReportKey(item: Pick<ReviewReportItem, 'bookingReviewId' | 'targetField'>): string {
  return `${item.bookingReviewId}:${item.targetField}`;
}
