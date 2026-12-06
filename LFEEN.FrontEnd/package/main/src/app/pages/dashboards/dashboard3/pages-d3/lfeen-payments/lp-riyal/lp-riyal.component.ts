import { Component, Input, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

/**
 * The Saudi riyal symbol in place of «ر.س» / "SAR" — the project's own SVG
 * (assets/images/logos/saudi-riyal.svg), drawn as a mask so it takes the text colour,
 * like the booking finance tab. The symbol is the same in both languages; only the
 * screen-reader label changes. Sized in em, so it follows the amount it sits next to.
 */
@Component({
  selector: 'app-lp-riyal',
  standalone: true,
  template: '',
  host: {
    role: 'img',
    '[attr.aria-label]': 'label',
    '[style.width.em]': 'size * 0.9',
    '[style.height.em]': 'size',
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
  `],
})
export class LpRiyalComponent {
  private translate = inject(TranslateService);
  /** Height relative to the surrounding text. */
  @Input() size = 0.85;

  get label(): string {
    return this.translate.currentLang === 'en' ? 'Saudi riyal' : 'ريال سعودي';
  }
}
