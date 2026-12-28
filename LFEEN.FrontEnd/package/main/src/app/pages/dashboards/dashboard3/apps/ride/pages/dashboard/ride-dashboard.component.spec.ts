import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { of } from 'rxjs';
import { RideDashboard, RideKpi } from '../../interfaces/ride-dashboard.model';
import { RideDashboardService } from '../../services/ride-dashboard.service';
import { RideDashboardComponent } from './ride-dashboard.component';

const kpi = (key: string, availability: string, value: number | null, change: number | null = null,
  changeUnit: RideKpi['changeUnit'] = null): RideKpi => ({ key, availability, value, change, changeUnit, comparedWith: null });

function dashboard(kpis: RideKpi[]): RideDashboard {
  return {
    period: 'today', fromUtc: '2026-12-23T00:00:00Z', toUtc: '2026-12-23T08:00:00Z', kpis, attention: [],
    counts: { pendingDriverReviews: 0, activeSos: 0, openSupportCases: 0, openRatingDisputes: 0 },
    recentTrips: [], generatedAtUtc: '2026-12-23T08:00:00Z',
  };
}

/** BUG-4640: a supported KPI with value=null is "—", not the commission's "not available yet". */
describe('RideDashboardComponent KPIs (BUG-4640)', () => {
  let fixture: ComponentFixture<RideDashboardComponent>;

  function setup(kpis: RideKpi[], lang?: string) {
    TestBed.configureTestingModule({
      imports: [RideDashboardComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [provideRouter([]), { provide: RideDashboardService, useValue: { get: () => of(dashboard(kpis)) } }],
    });
    if (lang) TestBed.inject(TranslateService).use(lang);
    fixture = TestBed.createComponent(RideDashboardComponent);
    fixture.detectChanges();
  }

  const card = (key: string) => fixture.componentInstance.kpis().find((c) => c.key === key)!;
  const cardEl = (index: number) => fixture.nativeElement.querySelectorAll('.ride-kpi')[index] as HTMLElement;

  it('shows "—" with the no-trips hint for cancellation_rate ok/null, and keeps "not available yet" for the unsupported commission', () => {
    setup([
      kpi('lfeen_commission', 'unsupported', null),
      kpi('completed_trips', 'ok', 0),
      kpi('online_captains', 'ok', 0),
      kpi('cancellation_rate', 'ok', null),
    ]);

    expect(card('cancellation_rate').unsupported).toBeFalse();
    expect(card('cancellation_rate').empty).toBeTrue();
    expect(card('cancellation_rate').delta).toBeNull();
    expect(card('lfeen_commission').unsupported).toBeTrue();
    expect(card('lfeen_commission').empty).toBeFalse();

    const cancel = cardEl(3);
    expect(cancel.querySelector('.ride-kpi-empty')?.textContent?.trim()).toBe('—');
    expect(cancel.textContent).toContain('d3.ride.dashboard.kpis.noTripsInPeriod');
    expect(cancel.textContent).not.toContain('d3.ride.dashboard.kpis.notAvailableHint');

    const commission = cardEl(0);
    expect(commission.textContent).toContain('d3.ride.dashboard.kpis.notAvailable');
    expect(commission.textContent).toContain('d3.ride.dashboard.kpis.notAvailableHint');
  });

  it('still shows 0 (not "—") for ok KPIs whose value is 0', () => {
    setup([kpi('completed_trips', 'ok', 0), kpi('online_captains', 'ok', 0)]);
    expect(card('completed_trips').empty).toBeFalse();
    expect(card('completed_trips').value).toBe('0');
    expect(cardEl(1).querySelector('.ride-kpi-value')?.textContent?.trim()).toBe('0');
  });

  it('formats a real cancellation rate with its points delta as before', () => {
    setup([kpi('cancellation_rate', 'ok', 12.5, -2, 'points')]);
    const c = card('cancellation_rate');
    expect(c.empty).toBeFalse();
    expect(c.value).toBe('12.5%');
    expect(c.delta).toBe('-2');
    expect(c.deltaTone).toBe('success');
    expect(c.pointsUnit).toBeTrue();
  });

  // TAS-3724: the relay now sends the commission in halalas; the card shows riyals.
  it('shows the commission in riyals (halalas ÷ 100) with its percent change', () => {
    setup([kpi('lfeen_commission', 'ok', 740870, 12.5, 'percent')]);
    const c = card('lfeen_commission');
    expect(c.unsupported).toBeFalse();
    expect(c.value).toBe('7,408.70');
    expect(c.delta).toBe('+12.5%');
    expect(c.deltaTone).toBe('success');
    expect(cardEl(0).querySelector('.ride-kpi-value')?.textContent).toContain('7,408.70');
  });

  it('shows a zero commission as 0.00 and hides the change when the relay sends none', () => {
    setup([kpi('lfeen_commission', 'ok', 0, null)]);
    expect(card('lfeen_commission').value).toBe('0.00');
    expect(card('lfeen_commission').delta).toBeNull();
  });

  // BUG-4696: the week/30-day cards showed the halalas as riyals ("5,303" / "18,417"), 100× the real commission.
  it('shows the BUG-4696 week and 30-day commissions in riyals, not halalas', () => {
    setup([kpi('lfeen_commission', 'ok', 5303, null)]);
    expect(card('lfeen_commission').value).toBe('53.03');
    expect(cardEl(0).querySelector('.ride-kpi-value')?.textContent).not.toContain('5,303');
    TestBed.resetTestingModule();

    setup([kpi('lfeen_commission', 'ok', 18417, null)]);
    expect(card('lfeen_commission').value).toBe('184.17');
    TestBed.resetTestingModule();

    // Thousands keep the separator and two decimals: 141207 halalas = 1,412.07 SAR.
    setup([kpi('lfeen_commission', 'ok', 141207, null)]);
    expect(card('lfeen_commission').value).toBe('1,412.07');
  });

  it('leaves the count KPIs undivided next to the commission', () => {
    setup([kpi('lfeen_commission', 'ok', 5303, null), kpi('completed_trips', 'ok', 9), kpi('online_captains', 'ok', 3)]);
    expect(card('lfeen_commission').value).toBe('53.03');
    expect(card('completed_trips').value).toBe('9');
    expect(card('online_captains').value).toBe('3');
  });

  // BUG-5196: change=null left a bare "vs yesterday" under the number.
  it('says there is no data to compare (not a bare "vs yesterday") when change is null', () => {
    setup([kpi('lfeen_commission', 'ok', 0, null), kpi('completed_trips', 'ok', 0, null), kpi('online_captains', 'ok', 0, null)]);
    expect(card('lfeen_commission').compareKey).toBe('noCompareBase');
    expect(card('completed_trips').compareKey).toBe('noCompareBase');
    [cardEl(0), cardEl(1)].forEach((el) => {
      const foot = el.querySelector('.ride-kpi-foot')!;
      expect(foot.querySelector('.ride-chip')).toBeNull();
      expect(foot.textContent).toContain('d3.ride.dashboard.kpis.noCompareBase');
      expect(foot.textContent).not.toContain('d3.ride.dashboard.kpis.vsYesterday');
    });
    // The live captains card describes the state, not a comparison: unchanged.
    expect(card('online_captains').compareKey).toBe('liveNow');
  });

  it('keeps "vs yesterday" with a 0% chip when the change is zero', () => {
    setup([kpi('completed_trips', 'ok', 4, 0, 'percent')]);
    const c = card('completed_trips');
    expect(c.delta).toBe('0%');
    expect(c.deltaTone).toBe('neutral');
    expect(c.compareKey).toBe('vsYesterday');
    expect(cardEl(1).querySelector('.ride-kpi-foot .ride-chip')).not.toBeNull();
  });

  it('keeps the period comparison text with a real change', () => {
    setup([kpi('completed_trips', 'ok', 9, -38.5, 'percent')]);
    expect(card('completed_trips').delta).toBe('-38.5%');
    expect(card('completed_trips').compareKey).toBe('vsYesterday');
    expect(cardEl(1).querySelector('.ride-kpi-foot')!.textContent).toContain('d3.ride.dashboard.kpis.vsYesterday');
  });

  it('uses the week and 30-day comparison texts only when there is a change', () => {
    setup([kpi('completed_trips', 'ok', 9, 65.2, 'percent'), kpi('lfeen_commission', 'ok', 500, null)]);
    fixture.componentInstance.period.set('week');
    expect(card('completed_trips').compareKey).toBe('vsPrevWeek');
    expect(card('lfeen_commission').compareKey).toBe('noCompareBase');
    fixture.componentInstance.period.set('month');
    expect(card('completed_trips').compareKey).toBe('vsPrevMonth');
    expect(card('lfeen_commission').compareKey).toBe('noCompareBase');
  });

  it('treats a missing KPI as unsupported', () => {
    setup([]);
    expect(card('cancellation_rate').unsupported).toBeTrue();
    expect(card('cancellation_rate').empty).toBeFalse();
  });

  it('shows the riyal sign (not "ر.س" text) after the commission', () => {
    setup([kpi('lfeen_commission', 'ok', 82700, null)]);
    const value = cardEl(0).querySelector('.ride-kpi-value')!;
    expect(value.querySelector('app-ride-riyal')).not.toBeNull();
    expect(value.textContent).not.toContain('ر.س');
  });

  it('puts the Arabic riyal sign on the left of the commission, larger', () => {
    setup([kpi('lfeen_commission', 'ok', 2357, null)]);
    const value = cardEl(0).querySelector('.ride-kpi-value') as HTMLElement;
    expect(value.getAttribute('dir')).toBe('ltr');
    const sign = value.querySelector('small.ride-kpi-cur') as HTMLElement;
    expect(sign.classList).toContain('is-lead');
    expect(value.firstElementChild).toBe(sign);
    // In the ltr box the sign comes before the digits, so it sits on their left.
    const range = document.createRange();
    range.setStartAfter(sign);
    range.setEndAfter(value.lastChild!);
    expect(range.toString().trim()).toBe('23.57');
    expect(parseFloat(getComputedStyle(sign).fontSize)).toBeGreaterThan(14);
  });

  it('keeps the English "SAR" after the commission at its usual size', () => {
    setup([kpi('lfeen_commission', 'ok', 2357, null)], 'en');
    const value = cardEl(0).querySelector('.ride-kpi-value') as HTMLElement;
    const sign = value.querySelector('small.ride-kpi-cur') as HTMLElement;
    expect(sign.classList).not.toContain('is-lead');
    expect(value.lastElementChild).toBe(sign);
    expect(value.textContent!.trim().startsWith('23.57')).toBeTrue();
  });
});

/** BUG-4837: the "Trip completed" chip text uses the success text token; the fare shows the riyal sign. */
describe('RideDashboardComponent latest trips (BUG-4837)', () => {
  let fixture: ComponentFixture<RideDashboardComponent>;
  const root = document.documentElement.style;

  const trip = (tripId: string, statusKey: string, fare: number) => ({
    tripId, statusKey, statusText: statusKey, isLive: false,
    createdAtUtc: '2026-12-23T09:44:00Z', statusChangedAtUtc: '2026-12-23T09:44:00Z',
    rider: { name: 'R' }, driver: { name: 'D' }, plateNumber: null, categoryKey: 'economy',
    fareHalalas: Math.round(fare * 100), fare, paymentMethod: 'cash',
    pickupAddress: null, dropoffAddress: null, endedBy: null, endReason: null,
  }) as unknown as RideDashboard['recentTrips'][number];

  beforeEach(() => {
    // The d3 tokens are global CSS the test bed doesn't load: give the two greens distinct values.
    root.setProperty('--d3-success', 'rgb(0, 153, 102)');
    root.setProperty('--d3-success-soft', 'rgb(231, 248, 240)');
    root.setProperty('--d3-success-text', 'rgb(4, 120, 87)');

    const data = { ...dashboard([]), recentTrips: [trip('aaaaaaaa-1', 'completed', 32.87), trip('bbbbbbbb-2', 'no_show', 32.96)] };
    TestBed.configureTestingModule({
      imports: [RideDashboardComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [provideRouter([]), { provide: RideDashboardService, useValue: { get: () => of(data) } }],
    });
    fixture = TestBed.createComponent(RideDashboardComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    root.removeProperty('--d3-success');
    root.removeProperty('--d3-success-soft');
    root.removeProperty('--d3-success-text');
  });

  const chips = () => Array.from(fixture.nativeElement.querySelectorAll('.ride-table .ride-chip')) as HTMLElement[];

  it('paints the completed chip text with --d3-success-text on --d3-success-soft', () => {
    const done = chips()[0];
    expect(done.getAttribute('data-tone')).toBe('success');
    const style = getComputedStyle(done);
    expect(style.color).toBe('rgb(4, 120, 87)');
    expect(style.backgroundColor).toBe('rgb(231, 248, 240)');
  });

  it('leaves the other statuses on their own tone', () => {
    expect(chips()[1].getAttribute('data-tone')).toBe('neutral');
    expect(getComputedStyle(chips()[1]).color).not.toBe('rgb(4, 120, 87)');
  });

  it('shows each fare with the riyal sign instead of "ر.س" text', () => {
    const fares = Array.from(fixture.nativeElement.querySelectorAll('.ride-table td.ride-num:not([dir])')) as HTMLElement[];
    expect(fares.length).toBe(2);
    expect(fares[0].textContent).toContain('32.87');
    fares.forEach((td) => {
      expect(td.querySelector('app-ride-riyal')).not.toBeNull();
      expect(td.textContent).not.toContain('ر.س');
    });
  });
});
