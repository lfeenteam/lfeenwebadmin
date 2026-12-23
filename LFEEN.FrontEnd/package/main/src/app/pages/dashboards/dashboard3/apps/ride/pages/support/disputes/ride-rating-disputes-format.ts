import { TranslateService } from '@ngx-translate/core';

/** TAS-3679: display helpers shared by the rating-disputes tab, one dispute's page and the trip page. */

export type RideRatingDisputeTextGroup = 'reason' | 'status' | 'filters';

/** A fixed value in words; the key itself (underscores as spaces) when untranslated. */
export function rideRatingDisputeText(translate: TranslateService, group: RideRatingDisputeTextGroup, key: string | null | undefined): string {
  if (!key) return '—';
  const id = `d3.ride.support.disputes.${group}.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : key.replace(/_/g, ' ');
}

/** Why a rating doesn't count (harsh_rater | support_case | dispute), short. Shared with the trips page. */
export function rideRatingExclusionText(translate: TranslateService, key: string | null | undefined): string {
  if (!key) return '';
  const id = `d3.ride.ratingExclusion.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : key.replace(/_/g, ' ');
}

/** The same reason in a sentence; '' when untranslated. */
export function rideRatingExclusionHint(translate: TranslateService, key: string | null | undefined): string {
  if (!key) return '';
  const id = `d3.ride.ratingExclusion.hint.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : '';
}

/** The stars' tone: 1–2 red, 3 amber, 4–5 green; none when not rated. */
export function rideRatingTone(stars: number | null | undefined): 'low' | 'mid' | 'high' | 'none' {
  if (!stars) return 'none';
  return stars <= 2 ? 'low' : stars === 3 ? 'mid' : 'high';
}
