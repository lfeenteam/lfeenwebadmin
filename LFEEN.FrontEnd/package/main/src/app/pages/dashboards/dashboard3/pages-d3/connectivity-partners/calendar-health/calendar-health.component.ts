import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ConnectivityService } from '../../../services/connectivity.service';
import { CALENDAR_FAILING_ALERT, CalendarFeedHealth } from '../../../interfaces/connectivity.model';
import { ConnectTabsComponent } from '../components/connect-tabs.component';
import { connectDate, connectErrorMessage, connectNumber, labelOr, readConnectError } from '../connectivity.util';
import { feedErrorGroup } from '../connectivity.labels';

// GET calendar-feeds/health: one card per platform. Read only; refreshed by hand (no live updates).
@Component({
  selector: 'app-calendar-health',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, ConnectTabsComponent],
  template: `
    <div class="da-root ch" [dir]="dir">
      <app-connect-tabs></app-connect-tabs>

      <div class="cn-head">
        <div>
          <h2>{{ 'd3.connect.calendar.title' | translate }}</h2>
          <p>{{ 'd3.connect.calendar.subtitle' | translate }}</p>
        </div>
        <button type="button" class="da-btn" [disabled]="loading" (click)="load()">
          @if (loading) { <span class="da-spin"></span> } @else { <i-tabler name="refresh" class="icon-18"></i-tabler> }
          {{ 'd3.connect.actions.refresh' | translate }}
        </button>
      </div>

      @if (loading && !items.length) {
        <app-dashboard-loading variant="table" [rows]="4"></app-dashboard-loading>
      } @else if (loadError) {
        <app-dashboard-empty variant="error" titleKey="d3.connect.empty.errorTitle" descKey="">
          <p class="cn-load-error">{{ loadError }}</p>
          <button type="button" class="da-btn sm" (click)="load()">{{ 'd3.connect.actions.retry' | translate }}</button>
        </app-dashboard-empty>
      } @else if (!items.length) {
        <app-dashboard-empty icon="calendar-off" titleKey="d3.connect.calendar.emptyTitle" descKey="d3.connect.calendar.emptyDesc"></app-dashboard-empty>
      } @else {
        <div class="ch__grid">
          @for (p of items; track p.platform) {
            <article class="da-card ch__card" [class.alert]="isAlert(p)">
              <header class="ch__top">
                <h3><i-tabler name="calendar-event" class="icon-18"></i-tabler>{{ platformLabel(p.platform) }}</h3>
                <div class="ch__share" [title]="(hasData(p) ? 'd3.connect.calendar.failingShare' : 'd3.connect.calendar.noData') | translate">
                  <span class="ch__share-label">{{ 'd3.connect.calendar.failingLabel' | translate }}</span>
                  <span class="ch__share-value da-ltr" dir="ltr" [class.alert]="isAlert(p)" [class.empty]="!hasData(p)">{{ share(p) }}</span>
                </div>
              </header>

              @if (!hasData(p)) {
                <p class="ch__nodata">{{ 'd3.connect.calendar.noData' | translate }}</p>
              }

              @if (isAlert(p)) {
                <div class="da-alert danger">
                  <i-tabler name="alert-triangle" class="icon-18"></i-tabler>
                  <p>{{ 'd3.connect.calendar.platformAlert' | translate }}</p>
                </div>
              }

              <dl class="ch__nums">
                <div><dt>{{ 'd3.connect.calendar.total' | translate }}</dt><dd>{{ num(p.total) }}</dd></div>
                <div class="ok"><dt>{{ 'd3.connect.calendar.healthy' | translate }}</dt><dd>{{ num(p.healthy) }}</dd></div>
                <div class="bad"><dt>{{ 'd3.connect.calendar.failing' | translate }}</dt><dd>{{ num(p.failing) }}</dd></div>
                <div><dt>{{ 'd3.connect.calendar.pending' | translate }}</dt><dd>{{ num(p.pending) }}</dd></div>
                <div class="warn"><dt>{{ 'd3.connect.calendar.held' | translate }}</dt><dd>{{ num(p.held) }}</dd></div>
                <div><dt>{{ 'd3.connect.calendar.paused' | translate }}</dt><dd>{{ num(p.paused) }}</dd></div>
              </dl>
              <p class="ch__note">{{ 'd3.connect.calendar.heldHint' | translate }}</p>

              <div class="ch__foot">
                <div>
                  <span>{{ 'd3.connect.calendar.lastSuccess' | translate }}</span>
                  <strong class="da-ltr" dir="ltr">{{ date(p.lastSuccessAtUtc) }}</strong>
                </div>
                <div>
                  <span>{{ 'd3.connect.calendar.topError' | translate }}</span>
                  <strong [title]="p.topErrorCode || ''">{{ errorLabel(p.topErrorCode) }}</strong>
                </div>
              </div>
            </article>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    @use '../connect';
    .ch__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
    .ch__card.alert { border-color: var(--d3-red-200); }
    .ch__top { display: flex; align-items: center; justify-content: space-between; gap: 10px;
      h3 { margin: 0; display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 800; color: var(--d3-ink-900); } }
    .ch__share { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.1; }
    .ch__share-label { font-size: 11px; font-weight: 700; color: var(--d3-ink-500); }
    .ch__share-value { font-size: 22px; font-weight: 800; color: var(--d3-green-600);
      &.alert { color: var(--d3-red-600); } &.empty { color: var(--d3-ink-500); } }
    .ch__nodata { margin: 0; font-size: 12px; font-weight: 600; color: var(--d3-ink-500); }
    .ch__nums { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 0;
      > div { padding: 8px 10px; border-radius: 10px; background: var(--d3-slate-50); }
      dt { font-size: 11px; font-weight: 700; color: var(--d3-ink-500); }
      dd { margin: 0; font-size: 16px; font-weight: 800; color: var(--d3-ink-900); }
      .ok dd { color: var(--d3-green-700); } .bad dd { color: var(--d3-red-600); } .warn dd { color: var(--d3-amber-700); } }
    .ch__note { margin: 0; font-size: 11px; font-weight: 600; color: var(--d3-ink-500); }
    .ch__foot { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; border-top: 1px solid var(--d3-slate-100); padding-top: 12px;
      span { display: block; font-size: 11px; font-weight: 700; color: var(--d3-ink-500); }
      strong { font-size: 13px; font-weight: 700; color: var(--d3-ink-900); } }
  `]
})
export class CalendarHealthComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly translate = inject(TranslateService);
  private readonly service = inject(ConnectivityService);

  lang = this.translate.currentLang || 'ar';
  items: CalendarFeedHealth[] = [];
  loading = false;
  loadError: string | null = null;

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => { this.lang = e.lang; });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.service.calendarHealth().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.items = list;
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        this.items = [];
        this.loadError = connectErrorMessage(readConnectError(err), this.translate);
      },
    });
  }

  /** failingShare is computed over the calendars being read (paused ones excluded); none read means no data. */
  hasData(p: CalendarFeedHealth): boolean {
    return (p.total ?? 0) - (p.paused ?? 0) > 0;
  }

  isAlert(p: CalendarFeedHealth): boolean {
    return this.hasData(p) && (p.failingShare ?? 0) >= CALENDAR_FAILING_ALERT;
  }

  share(p: CalendarFeedHealth): string {
    if (!this.hasData(p)) return '—';
    return `${Math.round((p.failingShare ?? 0) * 100)}%`;
  }

  platformLabel(platform: string): string {
    return labelOr(this.translate, `d3.connect.platforms.${platform}`, platform);
  }

  errorLabel(code: string | null): string {
    const group = feedErrorGroup(code);
    if (!group) return '—';
    return group === 'other' ? (code ?? '—') : this.translate.instant(`d3.connect.feedErrors.${group}`);
  }

  date(v: string | null): string {
    return connectDate(v, this.lang);
  }

  num(v: number): string {
    return connectNumber(v, this.lang);
  }
}
