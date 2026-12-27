import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';
import { RideFinanceApi } from '../../services/ride-finance.service';
import { toFinanceDashboard } from '../../utils/ride-finance-normalize';
import { riyadhToday, shiftDay } from '../../utils/ride-trips-normalize';
import { RideFinanceReportsComponent } from './ride-finance-reports.component';

const SUMMARY = toFinanceDashboard({
  money: { completedTrips: 34, fareHalalas: 141207 },
  byPaymentMethod: [
    { paymentMethodKey: 'transfer', completedTrips: 6, fareHalalas: 26000 },
    { paymentMethodKey: 'cash', completedTrips: 28, fareHalalas: 115207 },
  ],
});

const filterInvalid = (message = 'Unknown zone: xyz') =>
  new HttpErrorResponse({ status: 400, error: { errorCode: 'ADMIN_TRIPS_FILTER_INVALID', message } });

describe('RideFinanceReportsComponent (TAS-3724, A-037)', () => {
  let api: jasmine.SpyObj<RideFinanceApi>;
  let toastr: jasmine.SpyObj<ToastrService>;

  async function open(url = '/financial-reports') {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideNoopAnimations(),
        provideRouter([
          { path: 'financial-reports', component: RideFinanceReportsComponent },
          { path: 'finance', children: [] },
        ]),
        { provide: RideFinanceApi, useValue: api },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl(url, RideFinanceReportsComponent);
    harness.detectChanges();
    // Downloads are checked through the API call; nothing is saved to disk in the tests.
    const save = spyOn(component as any, 'save');
    return { harness, component, el: harness.routeNativeElement as HTMLElement, save };
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<RideFinanceApi>('RideFinanceApi', ['dashboard', 'exportCsv', 'options']);
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['success', 'error']);
    api.dashboard.and.returnValue(of(SUMMARY));
    api.options.and.returnValue(of({
      zones: [{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }],
      categories: [{ code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy' }],
    }));
    api.exportCsv.and.callFake((kind) => of({ blob: new Blob(['a,b']), fileName: `ride-finance-${kind}.csv` }));
  });

  it('starts on the last 30 days and shows the four reports with their columns', async () => {
    const { component, el } = await open();
    expect(component.to()).toBe(riyadhToday());
    expect(component.from()).toBe(shiftDay(riyadhToday(), -29));
    expect(component.days()).toBe(30);
    expect(el.querySelectorAll('.rr-report').length).toBe(4);
    expect(el.querySelectorAll('.rr-report')[0].querySelectorAll('.rr-columns span').length).toBe(9);
    // The fare by payment method for the same range, largest first.
    expect(api.dashboard).toHaveBeenCalledWith({ period: 'custom', from: component.from(), to: component.to() });
    expect(component.methodBars().map((m) => m.paymentMethodKey)).toEqual(['cash', 'transfer']);
  });

  it('downloads one report with the range, zone and category, and saves it', async () => {
    const { component, save } = await open();
    component.setZone('riyadh');
    component.setCategory('economy');
    expect(await component.download('trips')).toBeTrue();
    expect(api.exportCsv).toHaveBeenCalledWith('trips', { from: component.from(), to: component.to(), zone: 'riyadh', category: 'economy' });
    expect(save).toHaveBeenCalledWith(jasmine.objectContaining({ fileName: 'ride-finance-trips.csv' }));
    expect(component.stateOf('trips')).toBe('done');
  });

  it('does not ask the API for a range over 366 days, and says why', async () => {
    const { harness, component, el } = await open();
    component.onDate('from', '2024-01-01');
    harness.detectChanges();
    expect(component.rangeProblem()).toBe('tooLong');
    expect(await component.download('ledger')).toBeFalse();
    expect(api.exportCsv).not.toHaveBeenCalled();
    expect(el.querySelector('.rr-filters .rd-alert')?.textContent).toContain('d3.ride.finance.range.tooLong');
    expect((el.querySelector('.rr-report .rd-btn') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('shows the relay refusal of a filter under the filters', async () => {
    api.exportCsv.and.returnValue(throwError(() => filterInvalid()));
    const { harness, component, el, save } = await open();
    expect(await component.download('payments')).toBeFalse();
    harness.detectChanges();
    expect(save).not.toHaveBeenCalled();
    expect(el.querySelector('.rr-filters .rd-alert')?.textContent).toContain('Unknown zone: xyz');
    expect(component.stateOf('payments')).toBe('idle');
  });

  it('downloads the four files in order and stops at the first refusal', async () => {
    let calls = 0;
    api.exportCsv.and.callFake((kind) => (++calls === 2 ? throwError(() => filterInvalid()) : of({ blob: new Blob([]), fileName: kind })));
    const { component, save } = await open();
    await component.downloadAll();
    expect(api.exportCsv.calls.allArgs().map((a) => a[0])).toEqual(['trips', 'ledger']);
    expect(save).toHaveBeenCalledTimes(1);
    expect(component.downloadingAll()).toBeFalse();
  });

  it('toasts a server error without blocking the page', async () => {
    api.exportCsv.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    const { component } = await open();
    await component.download('trips');
    expect(toastr.error).toHaveBeenCalledWith('d3.ride.finance.errors.general');
    expect(component.blocked()).toBeNull();
  });

  it('replaces the page when Ride is not set up on the server', async () => {
    api.dashboard.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } })));
    const { component, el } = await open();
    expect(component.blocked()).toBe('unavailable');
    expect(el.querySelector('.rd-blocker')).not.toBeNull();
  });

  it('outlines the report the overview linked to (?report=)', async () => {
    const { el } = await open('/financial-reports?report=ledger');
    const focused = el.querySelectorAll('.rr-report.is-focused');
    expect(focused.length).toBe(1);
    expect(focused[0].getAttribute('aria-labelledby')).toBe('rr-ledger');
  });

  it('notes that zone / category filters leave captain debt links out of the payments file', async () => {
    const { harness, component, el } = await open();
    expect(el.querySelector('.rr-warn')).toBeNull();
    component.setZone('riyadh');
    harness.detectChanges();
    expect(el.querySelector('.rr-warn')?.textContent).toContain('d3.ride.finance.reports.paymentsZoneNote');
  });

  it('hides the zone and category pickers when their lists are not readable', async () => {
    api.options.and.returnValue(of({ zones: [], categories: [] }));
    const { el } = await open();
    // Only the two date pills stay in the filter row.
    expect(el.querySelectorAll('.rr-filter-row .rt-pill').length).toBe(2);
  });

  it('shows the zone and category pickers when the lists are readable', async () => {
    const { el } = await open();
    expect(el.querySelectorAll('.rr-filter-row .rt-pill').length).toBe(4);
  });

  describe('TAS-3889: the chart follows the zone and category', () => {
    it('asks again with the zone, then with the zone and category, as they are picked', async () => {
      const { component } = await open();
      const range = { period: 'custom', from: component.from(), to: component.to() };
      component.setZone('riyadh');
      expect(api.dashboard).toHaveBeenCalledWith({ ...range, zone: 'riyadh' } as any);
      component.setCategory('economy');
      expect(api.dashboard).toHaveBeenCalledWith({ ...range, zone: 'riyadh', category: 'economy' } as any);
      component.setZone(null);
      expect(api.dashboard.calls.mostRecent().args[0]).toEqual({ ...range, category: 'economy' } as any);
    });

    it('does not ask again when the same zone or category is picked', async () => {
      const { component } = await open();
      component.setZone('riyadh');
      const calls = api.dashboard.calls.count();
      component.setZone('riyadh');
      component.setCategory(null);
      expect(api.dashboard.calls.count()).toBe(calls);
    });

    it('keeps the zone and category when the dates change', async () => {
      const { component } = await open();
      component.setZone('riyadh');
      component.onDate('from', shiftDay(riyadhToday(), -6));
      expect(api.dashboard.calls.mostRecent().args[0]).toEqual(
        { period: 'custom', from: shiftDay(riyadhToday(), -6), to: riyadhToday(), zone: 'riyadh' } as any);
    });

    it('names the picked zone / category above the chart and no longer says it follows the dates only', async () => {
      const { harness, component, el } = await open();
      expect(el.querySelector('.rr-hint')?.textContent).toContain('d3.ride.finance.reports.allZonesCategories');
      component.setZone('riyadh');
      harness.detectChanges();
      expect(el.querySelector('.rr-hint')?.textContent).toContain('الرياض');
      expect(el.querySelector('.rr-hint')?.textContent).toContain('d3.ride.finance.reports.allCategories');
      expect(el.textContent).not.toContain('chartNote');
    });

    it('shows an unknown zone (404 ZONE_NOT_FOUND) under the filters and drops the previous figures', async () => {
      const { harness, component, el } = await open();
      expect(component.summary()).not.toBeNull();
      api.dashboard.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'ZONE_NOT_FOUND' } })));
      component.setZone('riyadh');
      harness.detectChanges();
      expect(component.blocked()).toBeNull();
      expect(component.summary()).toBeNull();
      expect(component.filterError()?.messageKey).toBe('d3.ride.finance.errors.zoneNotFound');
      expect(el.querySelector('.rr-filters .rd-alert')?.textContent).toContain('d3.ride.finance.errors.zoneNotFound');
      expect(el.querySelector('.rr-chart-filter-error')).not.toBeNull();
    });

    it('clears the refusal and shows the chart again once a valid zone is picked', async () => {
      const { harness, component, el } = await open();
      api.dashboard.and.returnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'CATEGORY_NOT_AVAILABLE' } })));
      component.setCategory('economy');
      expect(component.filterError()).not.toBeNull();
      api.dashboard.and.returnValue(of(SUMMARY));
      component.setCategory(null);
      harness.detectChanges();
      expect(component.filterError()).toBeNull();
      expect(component.summaryStatus()).toBe('ready');
      expect(el.querySelectorAll('.rr-bar-row').length).toBe(2);
    });

    it('keeps the last chart on a server error (not a filter refusal) with the retry', async () => {
      const { component } = await open();
      api.dashboard.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      component.setZone('riyadh');
      expect(component.filterError()).toBeNull();
      expect(component.summaryStatus()).toBe('error');
      expect(component.summary()).not.toBeNull();
    });
  });
});
