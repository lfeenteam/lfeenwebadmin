import { TranslateService } from '@ngx-translate/core';

/**
 * BUG-4096: success toast shown after a unit review section is approved or rejected,
 * e.g. "تم اعتماد قسم «شروط الوحدة» بنجاح." — before this the page went back silently.
 * `sectionKey` is the same key used under d3.unitReview.sections (terms, pricing, …).
 */
export function sectionDecisionMessage(translate: TranslateService, sectionKey: string, approved: boolean): string {
  const section = translate.instant(`d3.unitReview.sections.${sectionKey}.title`);
  return translate.instant(
    approved ? 'd3.unitReview.sectionToast.approved' : 'd3.unitReview.sectionToast.rejected',
    { section }
  );
}
