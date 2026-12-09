import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

// "Systems · Calendar health · Channel links · Channel issues" — one sidebar item
// (connectivity-partners), one permission (ConnectivityPartners.View), four screens.
@Component({
  selector: 'app-connect-tabs',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, TablerIconsModule, TranslateModule],
  template: `
    <nav class="da-root ct" [attr.aria-label]="'d3.connect.title' | translate">
      @for (tab of tabs; track tab.path) {
        <a class="ct__tab" [routerLink]="link(tab.path)"
           routerLinkActive="active" [routerLinkActiveOptions]="{ exact: !tab.path }" ariaCurrentWhenActive="page">
          <i-tabler [name]="tab.icon" class="icon-16"></i-tabler>
          {{ tab.labelKey | translate }}
        </a>
      }
    </nav>
  `,
  styles: [`
    @use '../connect';
    :host { display: block; margin-bottom: 20px; }
    .ct { display: inline-flex; gap: 4px; padding: 4px; border-radius: 12px; background: var(--d3-slate-100); max-width: 100%; overflow-x: auto; scrollbar-width: none; }
    .ct::-webkit-scrollbar { display: none; }
    .ct__tab {
      display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 16px; border-radius: 9px;
      font-size: 13px; font-weight: 700; color: var(--d3-ink-600); text-decoration: none; white-space: nowrap; flex-shrink: 0;
      transition: background 0.2s ease, color 0.2s ease;
      &:hover { color: var(--d3-ink-900); }
      &.active { background: var(--d3-ink-0); color: var(--d3-ink-900); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }
    }
    @media (max-width: 576px) { .ct__tab { padding: 0 12px; } }
  `]
})
export class ConnectTabsComponent {
  private readonly translate = inject(TranslateService);
  lang = this.translate.currentLang || 'ar';

  readonly tabs = [
    { path: '', icon: 'plug-connected', labelKey: 'd3.connect.tabs.partners' },
    { path: 'calendar-health', icon: 'calendar-stats', labelKey: 'd3.connect.tabs.calendarHealth' },
    { path: 'channel-connections', icon: 'link', labelKey: 'd3.connect.tabs.connections' },
    { path: 'channel-issues', icon: 'alert-triangle', labelKey: 'd3.connect.tabs.issues' },
  ];

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed()).subscribe(e => { this.lang = e.lang; });
  }

  link(path: string): string[] {
    return ['/', this.lang, 'd3', 'connectivity-partners', ...(path ? [path] : [])];
  }
}
