import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { Subscription, catchError, forkJoin, map, of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ConnectivityService } from '../../../../services/connectivity.service';
import { ConnectivityPartner, LIVE_CHECK_DAYS, SHADOW_DAY_OPTIONS, ShadowComparison } from '../../../../interfaces/connectivity.model';
import { connectErrorMessage, connectNumber, percent, readConnectError } from '../../connectivity.util';
import { UnitNightsDialogComponent, UnitNightsDialogData } from '../../components/unit-nights-dialog.component';
import { RovingFocusDirective } from '../../../../directives/roving-focus.directive';

@Component({
  selector: 'app-partner-units-tab',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, TablerIconsModule, TranslateModule, AppPluralPipe, DashboardEmptyComponent, DashboardLoadingComponent],
  template: `
    <div class="da-root un">
      <div class="un__bar">
        <p class="un__text">{{ 'd3.connect.units.desc' | translate }}</p>
        <div class="da-segmented un__days" role="radiogroup" appRovingFocus [attr.aria-label]="'d3.connect.units.period' | translate">
          @for (d of dayOptions; track d) {
            <button type="button" role="radio" [class.active]="days === d" [attr.aria-checked]="days === d" (click)="setDays(d)">
              {{ 'd3.connect.units.days' | appPlural: d }}
            </button>
          }
        </div>
      </div>
      @if (days !== liveCheckDays) {
        <p class="un__hint">
          <i-tabler name="info-circle" class="icon-16"></i-tabler>
          {{ 'd3.connect.units.readyHint' | translate: { days: liveCheckDays } }}
        </p>
      }

      @if (loading) {
        <app-dashboard-loading variant="table" [rows]="5"></app-dashboard-loading>
      } @else {
        <div class="table-box cards-on-mobile">
          <div class="table-responsive">
            <table class="table cn-table m-0">
              <thead>
                <tr>
                  <th>{{ 'd3.connect.units.table.unit' | translate }}</th>
                  <th>{{ 'd3.connect.units.table.room' | translate }}</th>
                  <th>{{ 'd3.connect.units.table.mode' | translate }}</th>
                  <th>{{ 'd3.connect.units.table.priced' | translate }}</th>
                  <th>{{ 'd3.connect.units.table.missing' | translate }}</th>
                  <th>{{ 'd3.connect.units.table.held' | translate }}</th>
                  <th>{{ 'd3.connect.units.table.closed' | translate }}</th>
                  <th>{{ 'd3.connect.units.table.difference' | translate }}</th>
                  <th [attr.title]="'d3.connect.units.readyHint' | translate: { days: liveCheckDays }">{{ 'd3.connect.units.table.ready' | translate }}</th>
                </tr>
              </thead>
              <tbody>
                @for (u of items; track u.mappingId) {
                  <tr class="cn-row" tabindex="0" (click)="open(u)" (keydown.enter)="open(u)">
                    <td class="cn-first cn-wide">
                      <span class="cn-name">{{ u.unitName || ('#' + u.unitId) }}</span>
                      @if (u.unitExternalId) { <span class="cn-sub da-mono" dir="ltr">{{ u.unitExternalId }}</span> }
                    </td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.units.table.room' | translate }}</span>
                      <span class="cn-cell da-mono" dir="ltr">{{ u.roomId || '—' }}</span>
                    </td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.units.table.mode' | translate }}</span>
                      <span class="cn-badge" [class.tone-green]="u.mode === 'Live'" [class.tone-violet]="u.mode !== 'Live'">
                        <span class="dot"></span>{{ ('d3.connect.mode.' + u.mode) | translate }}
                      </span>
                    </td>
                    <td><span class="mobile-field-label">{{ 'd3.connect.units.table.priced' | translate }}</span><span class="cn-cell">{{ num(u.nightsWithPartnerRate) }}</span></td>
                    <td><span class="mobile-field-label">{{ 'd3.connect.units.table.missing' | translate }}</span><span class="cn-cell" [class.un__bad]="u.nightsMissingPartnerRate > 0">{{ num(u.nightsMissingPartnerRate) }}</span></td>
                    <td><span class="mobile-field-label">{{ 'd3.connect.units.table.held' | translate }}</span><span class="cn-cell" [class.un__warn]="u.nightsHeld > 0">{{ num(u.nightsHeld) }}</span></td>
                    <td><span class="mobile-field-label">{{ 'd3.connect.units.table.closed' | translate }}</span><span class="cn-cell">{{ num(u.nightsClosedByPartner) }}</span></td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.units.table.difference' | translate }}</span>
                      <span class="cn-cell da-ltr" dir="ltr">{{ pct(u.averageDifferencePercent) }}</span>
                      <span class="cn-sub">{{ 'd3.connect.units.largest' | translate }} <span class="da-ltr" dir="ltr">{{ pct(u.largestDifferencePercent) }}</span></span>
                    </td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.units.table.ready' | translate }}</span>
                      @switch (ready(u)) {
                        @case (true) {
                          <span class="cn-badge tone-green"><i-tabler name="check" class="icon-14"></i-tabler>{{ 'd3.connect.units.ready' | translate }}</span>
                        }
                        @case (false) {
                          <span class="cn-badge tone-amber"><i-tabler name="x" class="icon-14"></i-tabler>{{ 'd3.connect.units.notReady' | translate }}</span>
                        }
                        @default { <span class="cn-cell">—</span> }
                      }
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="9" class="p-0 cn-empty">
                      @if (loadError) {
                        <app-dashboard-empty variant="error" titleKey="d3.connect.empty.errorTitle" descKey="">
                          <p class="cn-load-error">{{ loadError }}</p>
                          <button type="button" class="da-btn sm" (click)="load()">{{ 'd3.connect.actions.retry' | translate }}</button>
                        </app-dashboard-empty>
                      } @else {
                        <app-dashboard-empty icon="home-link" titleKey="d3.connect.units.emptyTitle" descKey="d3.connect.units.emptyDesc"></app-dashboard-empty>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    @use '../../connect';
    .un { display: flex; flex-direction: column; gap: 16px; }
    .un__bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .un__text { margin: 0; font-size: 13px; font-weight: 600; color: var(--d3-slate-600); line-height: 1.8; flex: 1 1 320px; }
    .un__days { width: 300px; max-width: 100%; }
    .un__bad { color: var(--d3-red-600); font-weight: 700; }
    .un__warn { color: var(--d3-amber-700); font-weight: 700; }
    .un__hint { margin: -8px 0 0; display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--d3-ink-600); }
  `]
})
export class PartnerUnitsTabComponent implements OnInit {
  @Input({ required: true }) partner!: ConnectivityPartner;
  @Input() canManage = false;
  @Output() changed = new EventEmitter<void>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly service = inject(ConnectivityService);

  readonly dayOptions = SHADOW_DAY_OPTIONS;
  readonly liveCheckDays = LIVE_CHECK_DAYS;
  days: number = LIVE_CHECK_DAYS;
  items: ShadowComparison[] = [];
  loading = false;
  loadError: string | null = null;
  /**
   * Go-live readiness by mappingId, from the core's 30-day comparison (the same check PUT mode applies).
   * null = the period on screen is 30 days, so each row's own readyForLive already is that check.
   * An empty map after a failed side request shows "—" rather than a guess.
   */
  private liveReady: Map<string, boolean> | null = null;
  private request?: Subscription;

  ngOnInit(): void {
    this.load();
  }

  setDays(d: number): void {
    if (d === this.days) return;
    this.days = d;
    this.load();
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    const readiness$ = this.days === LIVE_CHECK_DAYS
      ? of(null)
      : this.service.partnerShadow(this.partner.id, LIVE_CHECK_DAYS).pipe(
          map(list => new Map(list.map(u => [u.mappingId, u.readyForLive] as [string, boolean]))),
          catchError(() => of(new Map<string, boolean>())),
        );
    this.request = forkJoin({ list: this.service.partnerShadow(this.partner.id, this.days), ready: readiness$ })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ list, ready }) => {
          this.items = list;
          this.liveReady = ready;
          this.loading = false;
        },
        error: err => {
          this.items = [];
          this.liveReady = null;
          this.loading = false;
          this.loadError = connectErrorMessage(readConnectError(err), this.translate);
        },
      });
  }

  /** true / false = the core's go-live verdict on the first 30 days; null = unknown (side request failed). */
  ready(u: ShadowComparison): boolean | null {
    if (!this.liveReady) return u.readyForLive;
    return this.liveReady.get(u.mappingId) ?? null;
  }

  open(u: ShadowComparison): void {
    this.dialog.open<UnitNightsDialogComponent, UnitNightsDialogData, boolean>(UnitNightsDialogComponent, {
      width: '960px',
      maxWidth: '96vw',
      disableClose: true,
      autoFocus: false,
      direction: this.translate.currentLang === 'en' ? 'ltr' : 'rtl',
      data: { summary: u, days: this.days, canManage: this.canManage },
    }).afterClosed().subscribe(changedMode => {
      if (changedMode) {
        this.load();
        this.changed.emit();
      }
    });
  }

  num(v: number): string {
    return connectNumber(v, this.translate.currentLang || 'ar');
  }

  pct(v: number | null): string {
    return percent(v);
  }
}
