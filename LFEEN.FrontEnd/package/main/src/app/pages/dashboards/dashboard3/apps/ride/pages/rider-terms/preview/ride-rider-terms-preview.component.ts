import { Component, computed, input, linkedSignal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { RideRiderTermsBody } from '../../../interfaces/ride-rider-terms.model';

export type RideRiderTermsPreviewLang = 'ar' | 'en';

/**
 * The words around the terms on the rider app's consent sheet, in the language being previewed
 * (not the admin page's: an Arabic admin page can preview the English text). They stand for the
 * app's own copy, which the Flutter team owns; the preview is approximate and says so.
 */
const APP_COPY: Record<RideRiderTermsPreviewLang, { badge: string; lead: string; agree: string; cta: string; noTitle: string; noBody: string }> = {
  ar: {
    badge: 'تحديث على الشروط',
    lead: 'اقرأ الشروط ووافق عليها لتتمكن من طلب رحلتك.',
    agree: 'قرأت الشروط وأوافق عليها',
    cta: 'موافقة وطلب الرحلة',
    noTitle: 'العنوان',
    noBody: 'لم يُكتب النص بعد',
  },
  en: {
    badge: 'Terms updated',
    lead: 'Read and accept the terms to request your trip.',
    agree: 'I have read and accept the terms',
    cta: 'Accept and request trip',
    noTitle: 'Title',
    noBody: 'No text yet',
  },
};

/**
 * TAS-3815: how the terms being written look on the rider app's consent sheet (a realistic phone).
 * Front end only: it shows the editor's own four fields as they are typed, with no API call.
 * Arabic / English switch inside it; it starts on `startLang` (the page's language).
 */
@Component({
  selector: 'app-ride-rider-terms-preview',
  standalone: true,
  imports: [TranslateModule],
  templateUrl: './ride-rider-terms-preview.component.html',
  styleUrls: ['./ride-rider-terms-preview.component.scss'],
})
export class RideRiderTermsPreviewComponent {
  readonly body = input.required<RideRiderTermsBody>();
  readonly startLang = input<RideRiderTermsPreviewLang>('ar');
  /** The language of the field being written in (null before any): the preview turns to it. */
  readonly focusLang = input<RideRiderTermsPreviewLang | null>(null);

  /**
   * Follows the field being written in (else the page's language); the admin may still switch
   * inside the preview, until they write in a field of the other language.
   */
  readonly lang = linkedSignal<RideRiderTermsPreviewLang>(() => this.focusLang() ?? this.startLang());

  readonly copy = computed(() => APP_COPY[this.lang()]);
  readonly title = computed(() => (this.lang() === 'ar' ? this.body().titleAr : this.body().titleEn).trim());
  readonly text = computed(() => (this.lang() === 'ar' ? this.body().bodyAr : this.body().bodyEn).trim());

  setLang(l: RideRiderTermsPreviewLang): void {
    this.lang.set(l);
  }
}
