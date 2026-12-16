import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ConnectivityService } from '../../../services/connectivity.service';
import { LIVE_CHECK_DAYS, MappingMode, MappingModeBody, ShadowComparison, ShadowNight } from '../../../interfaces/connectivity.model';
import { connectErrorMessage, connectNumber, percent, readConnectError } from '../connectivity.util';
import { ConnectConfirmData, ConnectConfirmDialogComponent, ConnectConfirmResult, CONNECT_CONFIRM_A11Y } from './connect-confirm-dialog.component';

export interface UnitNightsDialogData {
  summary: ShadowComparison;
  days: number;
  canManage: boolean;
}

type NightState = 'held' | 'closed' | 'missing' | 'ok';

/** Night-by-night price comparison of one mapped unit + the Shadow ⇄ Live switch. Closes with true when the mode changed. */
@Component({
  selector: 'app-unit-nights-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, DashboardLoadingComponent],
  template: `
    <div class="da-root da-dialog nd">
      <div class="da-dialog__head">
        <span class="da-dialog__icon"><i-tabler name="calendar-dollar" class="icon-20"></i-tabler></span>
        <h2>
          {{ unit.unitName || ('#' + unit.unitId) }}
          @if (unit.roomId) { <small class="da-muted da-mono" dir="ltr">· {{ unit.roomId }}</small> }
        </h2>
        <span class="cn-badge" [class.tone-green]="mode === 'Live'" [class.tone-violet]="mode !== 'Live'">
          <span class="dot"></span>{{ ('d3.connect.mode.' + mode) | translate }}
        </span>
      </div>

      <div class="da-dialog__body">
        <div class="nd__stats">
          <div><span>{{ 'd3.connect.units.table.priced' | translate }}</span><strong>{{ num(unit.nightsWithPartnerRate) }}</strong></div>
          <div [class.bad]="unit.nightsMissingPartnerRate > 0"><span>{{ 'd3.connect.units.table.missing' | translate }}</span><strong>{{ num(unit.nightsMissingPartnerRate) }}</strong></div>
          <div [class.warn]="unit.nightsHeld > 0"><span>{{ 'd3.connect.units.table.held' | translate }}</span><strong>{{ num(unit.nightsHeld) }}</strong></div>
          <div><span>{{ 'd3.connect.units.table.closed' | translate }}</span><strong>{{ num(unit.nightsClosedByPartner) }}</strong></div>
          <div><span>{{ 'd3.connect.units.table.difference' | translate }}</span><strong class="da-ltr" dir="ltr">{{ pct(unit.averageDifferencePercent) }}</strong></div>
          <div><span>{{ 'd3.connect.units.largest' | translate }}</span><strong class="da-ltr" dir="ltr">{{ pct(unit.largestDifferencePercent) }}</strong></div>
        </div>

        <div class="nd__legend">
          <span><i class="sw held"></i>{{ 'd3.connect.nights.legend.held' | translate }}</span>
          <span><i class="sw closed"></i>{{ 'd3.connect.nights.legend.closed' | translate }}</span>
          <span><i class="sw missing"></i>{{ 'd3.connect.nights.legend.missing' | translate }}</span>
        </div>

        @if (loading) {
          <app-dashboard-loading variant="table" [rows]="6"></app-dashboard-loading>
        } @else if (loadError) {
          <div class="da-alert danger">
            <i-tabler name="alert-circle" class="icon-18"></i-tabler>
            <div class="da-alert__body">
              <p>{{ loadError }}</p>
              <button type="button" class="da-btn sm" (click)="load()">{{ 'd3.connect.actions.retry' | translate }}</button>
            </div>
          </div>
        } @else {
          <div class="nd__table table-responsive">
            <table class="table cn-table m-0">
              <thead>
                <tr>
                  <th>{{ 'd3.connect.nights.date' | translate }}</th>
                  <th>{{ 'd3.connect.nights.lfeenRate' | translate }}</th>
                  <th>{{ 'd3.connect.nights.partnerRate' | translate }}</th>
                  <th>{{ 'd3.connect.nights.difference' | translate }}</th>
                  <th>{{ 'd3.connect.nights.heldRate' | translate }}</th>
                  <th>{{ 'd3.connect.nights.available' | translate }}</th>
                  <th>{{ 'd3.connect.nights.minStay' | translate }}</th>
                </tr>
              </thead>
              <tbody>
                @for (n of nights; track n.date) {
                  <tr [ngClass]="'night-' + state(n)">
                    <!-- da-ltr is inline-block: keep it on a span, never on the td, or the cells collapse into one -->
                    <td><span class="da-ltr da-mono" dir="ltr">{{ n.date }}</span></td>
                    <td><span class="da-ltr" dir="ltr">{{ money(n.lfeenRate) }}</span></td>
                    <td>
                      @if (n.partnerRate === null) { <span class="nd__flag missing">{{ 'd3.connect.nights.noRate' | translate }}</span> }
                      @else { <span class="da-ltr" dir="ltr">{{ money(n.partnerRate) }}</span> }
                    </td>
                    <td><span class="da-ltr" dir="ltr">{{ pct(n.differencePercent) }}</span></td>
                    <td>
                      @if (n.heldRate !== null) { <span class="nd__flag held da-ltr" dir="ltr">{{ money(n.heldRate) }}</span> } @else { — }
                    </td>
                    <td>
                      @if (n.stopSell || n.available === 0) { <span class="nd__flag closed">{{ 'd3.connect.nights.closed' | translate }}</span> }
                      @else { {{ n.available ?? '—' }} }
                    </td>
                    <td>{{ n.minStay ?? '—' }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="nd__empty">{{ 'd3.connect.nights.empty' | translate }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        }

        @if (notReady) {
          <div class="da-alert warning" role="alert">
            <i-tabler name="alert-triangle" class="icon-18"></i-tabler>
            <div class="da-alert__body">
              <p>{{ 'd3.connect.errors.PARTNER_NOT_READY_FOR_LIVE' | translate }}</p>
              @if (notReady.nightsMissingPartnerRate !== undefined) {
                <p>{{ 'd3.connect.nights.notReadyDetail' | translate: { days: notReady.days || liveCheckDays, missing: notReady.nightsMissingPartnerRate, held: notReady.nightsHeld ?? 0 } }}</p>
              }
            </div>
          </div>
        }

        @if (data.canManage && mode === 'Shadow' && !notReady && data.days !== liveCheckDays) {
          <p class="nd__hint">
            <i-tabler name="info-circle" class="icon-16"></i-tabler>
            {{ 'd3.connect.nights.liveCheckHint' | translate: { days: liveCheckDays } }}
          </p>
        }

        @if (data.canManage && mode === 'Shadow') {
          <label class="da-check">
            <input type="checkbox" [(ngModel)]="offersAllowed" />
            {{ 'd3.connect.nights.allowOffers' | translate }}
          </label>
        }
      </div>

      <div class="da-dialog__footer">
        <button type="button" class="da-btn" (click)="close()">{{ 'd3.connect.actions.close' | translate }}</button>
        @if (data.canManage) {
          @if (mode === 'Shadow') {
            @if (notReady) {
              <button type="button" class="da-btn danger" [disabled]="switching" (click)="goLive(true)">
                @if (switching) { <span class="da-spin"></span> }
                {{ 'd3.connect.nights.goLiveAnyway' | translate }}
              </button>
            } @else {
              <button type="button" class="da-btn primary" [disabled]="switching" (click)="goLive(false)">
                @if (switching) { <span class="da-spin"></span> } @else { <i-tabler name="player-play" class="icon-18"></i-tabler> }
                {{ 'd3.connect.nights.goLive' | translate }}
              </button>
            }
          } @else {
            <button type="button" class="da-btn danger-outline" [disabled]="switching" (click)="backToShadow()">
              @if (switching) { <span class="da-spin"></span> } @else { <i-tabler name="arrow-back-up" class="icon-18"></i-tabler> }
              {{ 'd3.connect.nights.backToShadow' | translate }}
            </button>
          }
        }
      </div>
    </div>
  `,
  styles: [`
    @use '../connect';
    .nd h2 small { font-size: 13px; font-weight: 700; }
    .nd__stats {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px;
      > div { padding: 10px 12px; border-radius: 12px; background: var(--d3-slate-50); border: 1px solid var(--d3-slate-200); display: flex; flex-direction: column; gap: 2px; }
      span { font-size: 11px; font-weight: 700; color: var(--d3-ink-500); }
      strong { font-size: 16px; font-weight: 800; color: var(--d3-ink-900); }
      .bad strong { color: var(--d3-red-600); }
      .warn strong { color: var(--d3-amber-700); }
    }
    .nd__legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; font-weight: 600; color: var(--d3-ink-600);
      span { display: inline-flex; align-items: center; gap: 6px; } }
    .sw { width: 12px; height: 12px; border-radius: 3px; display: inline-block;
      &.held { background: var(--d3-amber-100); } &.closed { background: var(--d3-slate-200); } &.missing { background: var(--d3-red-100); } }
    .nd__table { max-height: 46vh; overflow: auto; border: 1px solid var(--d3-slate-200); border-radius: 12px;
      thead th { position: sticky; top: 0; background: var(--d3-slate-50); z-index: 1; }
      td { padding: 8px 14px !important; font-size: 13px; white-space: nowrap; } }
    tr.night-held { background: var(--d3-amber-50); }
    tr.night-closed { background: var(--d3-slate-100); }
    tr.night-missing { background: var(--d3-red-50); }
    .nd__flag { font-size: 12px; font-weight: 700; padding: 1px 8px; border-radius: 10px;
      &.held { background: var(--d3-amber-100); color: var(--d3-amber-800); }
      &.closed { background: var(--d3-slate-200); color: var(--d3-slate-700); }
      &.missing { background: var(--d3-red-100); color: var(--d3-red-700); } }
    .nd__hint { margin: 0; display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--d3-ink-600); }
    .nd__empty { text-align: center !important; color: var(--d3-ink-500); padding: 24px !important; }
  `]
})
export class UnitNightsDialogComponent implements OnInit {
  readonly data = inject<UnitNightsDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<UnitNightsDialogComponent, boolean>);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(ConnectivityService);

  readonly liveCheckDays = LIVE_CHECK_DAYS;
  unit: ShadowComparison = this.data.summary;
  mode: MappingMode = this.data.summary.mode;
  nights: ShadowNight[] = [];
  loading = false;
  loadError: string | null = null;
  switching = false;
  offersAllowed = false;
  /** The comparison from 409 PARTNER_NOT_READY_FOR_LIVE — the admin may go on anyway. */
  notReady: Partial<ShadowComparison> | null = null;
  private modeChanged = false;

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.service.mappingShadow(this.unit.mappingId, this.data.days).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.loading = false;
        this.unit = { ...this.unit, ...res };
        this.mode = res.mode ?? this.mode;
        this.nights = res.nights ?? [];
      },
      error: err => {
        this.loading = false;
        this.loadError = connectErrorMessage(readConnectError(err), this.translate);
      },
    });
  }

  state(n: ShadowNight): NightState {
    if (n.heldRate !== null && n.heldRate !== undefined) return 'held';
    if (n.stopSell || n.available === 0) return 'closed';
    if (n.partnerRate === null || n.partnerRate === undefined) return 'missing';
    return 'ok';
  }

  goLive(confirmNotReady: boolean): void {
    this.send({ mode: 'Live', confirmNotReady, lfeenOffersAllowed: this.offersAllowed });
  }

  backToShadow(): void {
    this.dialog.open<ConnectConfirmDialogComponent, ConnectConfirmData, ConnectConfirmResult>(ConnectConfirmDialogComponent, {
      ...CONNECT_CONFIRM_A11Y,
      width: '460px',
      maxWidth: '94vw',
      disableClose: true,
      direction: this.translate.currentLang === 'en' ? 'ltr' : 'rtl',
      data: {
        title: this.translate.instant('d3.connect.nights.backToShadow'),
        lines: [this.translate.instant('d3.connect.nights.backToShadowConfirm')],
        confirmLabel: this.translate.instant('d3.connect.nights.backToShadow'),
        icon: 'arrow-back-up',
      },
    }).afterClosed().subscribe(r => {
      if (r?.action === 'confirm') this.send({ mode: 'Shadow' });
    });
  }

  private send(body: MappingModeBody): void {
    this.switching = true;
    this.service.setMappingMode(this.unit.mappingId, body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.switching = false;
        this.notReady = null;
        this.modeChanged = true;
        this.mode = res?.mode ?? body.mode;
        this.unit = { ...this.unit, mode: this.mode };
        this.toastr.success(this.translate.instant(this.mode === 'Live' ? 'd3.connect.toasts.wentLive' : 'd3.connect.toasts.backToShadow'));
        // res.shadow is always the core's 30-day summary — reload at the period on screen so the cards match the table.
        this.load();
      },
      error: err => {
        this.switching = false;
        const e = readConnectError(err);
        if (e.code === 'PARTNER_NOT_READY_FOR_LIVE') {
          this.notReady = (e.data && typeof e.data === 'object' ? e.data : {}) as Partial<ShadowComparison>;
          return;
        }
        this.toastr.error(connectErrorMessage(e, this.translate));
      },
    });
  }

  close(): void {
    this.ref.close(this.modeChanged);
  }

  num(v: number): string {
    return connectNumber(v, this.translate.currentLang || 'ar');
  }

  pct(v: number | null): string {
    return percent(v);
  }

  money(v: number | null): string {
    if (v === null || v === undefined) return '—';
    return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
}
