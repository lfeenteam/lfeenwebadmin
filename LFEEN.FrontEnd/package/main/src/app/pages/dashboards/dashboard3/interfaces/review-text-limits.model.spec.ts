import { TranslateService } from '@ngx-translate/core';
import {
  REVIEW_FINAL_NOTES_MAX,
  REVIEW_REJECTION_REASON_MAX,
  reviewTextTooLongMessage
} from './review-text-limits.model';

describe('reviewTextTooLongMessage (BUG-3848)', () => {
  let translate: jasmine.SpyObj<TranslateService>;

  beforeEach(() => {
    translate = jasmine.createSpyObj<TranslateService>('TranslateService', ['instant']);
    translate.instant.and.callFake(((key: string, params?: { max: number }) => `${key}|${params?.max}`) as any);
  });

  it('matches the database column limits', () => {
    expect(REVIEW_REJECTION_REASON_MAX).toBe(1000);
    expect(REVIEW_FINAL_NOTES_MAX).toBe(2000);
  });

  it('maps REJECTION_REASON_TOO_LONG to the rejection-reason message with max 1000', () => {
    expect(reviewTextTooLongMessage('REJECTION_REASON_TOO_LONG', translate))
      .toBe('d3.reviewTextLimits.rejectionReasonTooLong|1000');
  });

  it('maps FINAL_NOTES_TOO_LONG to the final-notes message with max 2000', () => {
    expect(reviewTextTooLongMessage('FINAL_NOTES_TOO_LONG', translate))
      .toBe('d3.reviewTextLimits.finalNotesTooLong|2000');
  });

  it('returns null for any other code so existing error handling is unchanged', () => {
    for (const code of ['REJECTION_REASON_REQUIRED', 'ALREADY_APPROVED', 'IsBanned', '', null, undefined]) {
      expect(reviewTextTooLongMessage(code, translate)).toBeNull();
    }
    expect(translate.instant).not.toHaveBeenCalled();
  });
});
