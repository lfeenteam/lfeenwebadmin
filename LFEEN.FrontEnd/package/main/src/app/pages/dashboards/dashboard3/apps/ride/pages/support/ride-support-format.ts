import { TranslateService } from '@ngx-translate/core';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';

/** TAS-3673: display helpers shared by the lost items & complaints list and one case's page. */

export type RideSupportTextGroup = 'kind' | 'role' | 'status' | 'outcome' | 'answer' | 'category';

/** A fixed value in words; the key itself (underscores as spaces) when untranslated. */
export function rideSupportText(translate: TranslateService, group: RideSupportTextGroup, key: string | null | undefined): string {
  if (!key) return '—';
  const id = `d3.ride.support.${group}.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : key.replace(/_/g, ' ');
}

/** How long ago: "5 min" / "3 h" / "2 days". '' when unknown. */
export function rideSupportAge(translate: TranslateService, fromUtc: string | null, nowMs: number): string {
  const t = Date.parse(fromUtc ?? '');
  if (Number.isNaN(t)) return '';
  const m = Math.max(0, Math.floor((nowMs - t) / 60_000));
  // Plural forms by count (BUG-4993): دقيقة، ساعتين، 3 ساعات، 11 ساعة / 1 h, 3 h.
  if (m < 60) return translatePlural(translate, 'd3.ride.support.age.minutes', Math.max(1, m));
  const h = Math.floor(m / 60);
  if (h < 24) return translatePlural(translate, 'd3.ride.support.age.hours', h);
  return translatePlural(translate, 'd3.ride.support.age.days', Math.floor(h / 24));
}

/** The captain's answer applies to a rider's lost item only. */
export function rideSupportHasAnswer(kind: string, reporterRole: string): boolean {
  return kind === 'lost_item' && reporterRole === 'rider';
}
