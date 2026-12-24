import { Component, inject } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

/**
 * TAS-3596: the Saudi riyal sign after an amount, the same image the admin uses elsewhere
 * (settlements, wallet): the symbol in Arabic, "SAR" in English. Screen readers hear the currency
 * name instead of the picture.
 */
@Component({
  selector: 'app-ride-riyal',
  standalone: true,
  imports: [TranslateModule],
  template: `<img [src]="src()" alt="" aria-hidden="true" class="rr-img" [class.is-text]="isEnglish()"><span class="rr-sr">{{ 'd3.ride.currency' | translate }}</span>`,
  styles: [`
    :host { display: inline-flex; align-items: center; margin-inline-start: 0.25em; vertical-align: -0.06em; }
    .rr-img { width: 0.85em; height: 0.85em; }
    .rr-img.is-text { width: 1.7em; }
    :host-context(.dark-theme) .rr-img { filter: brightness(0) invert(0.92); }
    :host(.is-inverse) .rr-img { filter: brightness(0) invert(1); }
    .rr-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `],
})
export class RideRiyalComponent {
  private translate = inject(TranslateService);

  isEnglish(): boolean {
    return this.translate.currentLang === 'en';
  }

  src(): string {
    return this.isEnglish() ? './assets/images/logos/saudi-riyal-en.svg' : './assets/images/logos/saudi-riyal.svg';
  }
}
