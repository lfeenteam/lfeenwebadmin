import { Component, DestroyRef, ElementRef, Injector, Input, afterNextRender, inject, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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
    <nav #tabs class="lp-tabs" [attr.aria-label]="'d3.lfeenPayments.title' | translate">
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

  private readonly injector = inject(Injector);
  private readonly tabs = viewChild<ElementRef<HTMLElement>>('tabs');
  private destroyed = false;

  constructor() {
    // BUG-4091: each screen creates its own nav, so the strip always opens at its start;
    // on a narrow screen the active tab can sit off-screen. Bring it into view once drawn,
    // again when the web font lands (tab widths change) and after a language switch.
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    afterNextRender(() => {
      this.revealActiveTab();
      document.fonts?.ready.then(() => this.revealActiveTab());
    });
    this.translate.onLangChange
      .pipe(takeUntilDestroyed())
      .subscribe(() => afterNextRender(() => this.revealActiveTab(), { injector: this.injector }));
  }

  get lang(): string {
    return this.translate.currentLang === 'en' ? 'en' : 'ar';
  }

  /**
   * Scrolls only the tab strip itself (never the page, unlike scrollIntoView, which would
   * jump the page when the strip is above the fold, e.g. after scroll is restored on back).
   * Works from rect deltas, so RTL and LTR need no special handling.
   */
  private revealActiveTab(): void {
    const nav = this.tabs()?.nativeElement;
    if (this.destroyed || !nav || nav.scrollWidth <= nav.clientWidth) return;
    const tab = nav.querySelector<HTMLElement>('.lp-tab.is-active');
    if (!tab) return;
    const gap = 6; // ≈ the strip's padding + border, so the tab doesn't touch the edge
    const n = nav.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    let delta = 0;
    if (t.left < n.left + gap) delta = t.left - n.left - gap;
    else if (t.right > n.right - gap) delta = t.right - n.right + gap;
    if (delta) nav.scrollLeft += delta;
  }
}
