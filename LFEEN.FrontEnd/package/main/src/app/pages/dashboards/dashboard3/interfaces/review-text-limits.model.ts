import { TranslateService } from '@ngx-translate/core';

/**
 * BUG-3848: column limits for the admin's free-text review fields on the
 * property and unit review pages (Admin*Review_RejectionReason nvarchar(1000),
 * AdminReview_FinalNotes nvarchar(2000) — same for UnitAdminReview). The core
 * refuses anything longer with REJECTION_REASON_TOO_LONG / FINAL_NOTES_TOO_LONG,
 * so the textareas cap input at the same length and show a counter.
 */
export const REVIEW_REJECTION_REASON_MAX = 1000;
export const REVIEW_FINAL_NOTES_MAX = 2000;

const TOO_LONG_MESSAGES: Record<string, { key: string; max: number }> = {
  REJECTION_REASON_TOO_LONG: { key: 'd3.reviewTextLimits.rejectionReasonTooLong', max: REVIEW_REJECTION_REASON_MAX },
  FINAL_NOTES_TOO_LONG: { key: 'd3.reviewTextLimits.finalNotesTooLong', max: REVIEW_FINAL_NOTES_MAX }
};

/** The translated "too long" message for those two codes, or null for any other code. */
export function reviewTextTooLongMessage(errorCode: string | null | undefined, translate: TranslateService): string | null {
  const entry = errorCode ? TOO_LONG_MESSAGES[errorCode] : undefined;
  return entry ? translate.instant(entry.key, { max: entry.max }) : null;
}
