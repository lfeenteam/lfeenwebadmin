import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

export type LpSection = 'merchants' | 'clients' | 'payments' | 'refunds' | 'events' | 'return-domains' | 'reconciliation';

/** The same sections as the side menu group, as tabs at the top of each screen. */
export const LP_SECTIONS: { key: LpSection; icon: string; label: string }[] = [
  { key: 'merchants', icon: 'building-store', label: 'd3.lfeenPayments.nav.merchants' },
  { key: 'clients', icon: 'plug-connected', label: 'd3.lfeenPayments.nav.clients' },
  // Contract v2 (TAS-3053)
  { key: 'payments', icon: 'receipt-2', label: 'd3.lfeenPayments.nav.payments' },
  { key: 'refunds', icon: 'receipt-refund', label: 'd3.lfeenPayments.nav.refunds' },
  { key: 'events', icon: 'send', label: 'd3.lfeenPayments.nav.events' },
  { key: 'return-domains', icon: 'world-www', label: 'd3.lfeenPayments.nav.returnDomains' },
  { key: 'reconciliation', icon: 'scale', label: 'd3.lfeenPayments.nav.reconciliation' },
];

@Component({
  selector: 'app-lp-nav',
  standalone: true,
  imports: [CommonModule, RouterLink, TablerIconsModule, TranslateModule],
  template: `
    <nav class="lp-tabs" [attr.aria-label]="'d3.lfeenPayments.title' | translate">
      @for (s of sections; track s.key) {
        <a class="lp-tab" [class.is-active]="s.key === active" [attr.aria-current]="s.key === active ? 'page' : null"
          [routerLink]="['/', lang, 'd3', 'lfeen-payments', s.key]">
          <i-tabler [name]="s.icon" class="icon-16"></i-tabler>{{ s.label | translate }}
        </a>
      }
    </nav>
  `,
  styleUrl: './lp-nav.component.scss',
})
export class LpNavComponent {
  private translate = inject(TranslateService);
  @Input({ required: true }) active!: LpSection;
  readonly sections = LP_SECTIONS;

  get lang(): string {
    return this.translate.currentLang === 'en' ? 'en' : 'ar';
  }
}
