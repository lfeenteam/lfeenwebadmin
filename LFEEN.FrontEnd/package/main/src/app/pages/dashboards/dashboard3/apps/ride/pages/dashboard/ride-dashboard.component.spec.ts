import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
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

  function setup(kpis: RideKpi[]) {
    TestBed.configureTestingModule({
      imports: [RideDashboardComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [provideRouter([]), { provide: RideDashboardService, useValue: { get: () => of(dashboard(kpis)) } }],
    });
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

  it('treats a missing KPI as unsupported', () => {
    setup([]);
    expect(card('cancellation_rate').unsupported).toBeTrue();
    expect(card('cancellation_rate').empty).toBeFalse();
  });
});
