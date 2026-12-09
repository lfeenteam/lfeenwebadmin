import { Component, Input, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

/**
 * The currency next to an amount. In Arabic it is the Saudi riyal symbol — the project's
 * own SVG (assets/images/logos/saudi-riyal.svg), drawn as a mask so it takes the text
 * colour, like the booking finance tab. In English it is the text "SAR" instead.
 * Sized in em, so it follows the amount it sits next to.
 */
@Component({
  selector: 'app-lp-riyal',
  standalone: true,
  template: `@if (isEn) {SAR}`,
  host: {
    role: 'img',
    '[attr.aria-label]': 'label',
    '[class.is-text]': 'isEn',
    '[style.width.em]': 'isEn ? null : size * 0.9',
    '[style.height.em]': 'isEn ? null : size',
    '[style.font-size.em]': 'isEn ? size * 0.85 : null',
  },
  styles: [`
    :host {
      display: inline-block;
      flex: none;
      vertical-align: -0.1em;
      background-color: currentColor;
      -webkit-mask: url('/assets/images/logos/saudi-riyal.svg') center / contain no-repeat;
      mask: url('/assets/images/logos/saudi-riyal.svg') center / contain no-repeat;
    }
    /* English: plain "SAR" text in the same colour, no symbol. */
    :host(.is-text) {
      background: none;
      -webkit-mask: none;
      mask: none;
      vertical-align: baseline;
      font-weight: 700;
      line-height: 1;
      letter-spacing: 0.02em;
    }
    /* High contrast (BUG-3507): forced-colors swaps the background for Canvas, which
       would paint the masked symbol in the page colour and hide it. Keep it in the
       system text colour instead. Only applies in forced-colors; normal mode is untouched.
       The English text needs nothing: forced-colors already gives text CanvasText. */
    @media (forced-colors: active) {
      :host(:not(.is-text)) {
        forced-color-adjust: none;
        background-color: CanvasText;
      }
    }
  `],
})
export class LpRiyalComponent {
  private translate = inject(TranslateService);
  /** Height relative to the surrounding text. */
  @Input() size = 0.85;

  get isEn(): boolean {
    return this.translate.currentLang === 'en';
  }

  get label(): string {
    return this.isEn ? 'Saudi riyal' : 'ريال سعودي';
  }
}
