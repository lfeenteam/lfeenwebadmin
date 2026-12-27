import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { of, throwError } from 'rxjs';
import { RideFinanceDashboard } from '../../interfaces/ride-finance.model';
import { RideFinanceApi } from '../../services/ride-finance.service';
import { toFinanceDashboard } from '../../utils/ride-finance-normalize';
import { RideFinanceComponent } from './ride-finance.component';

const DATA: RideFinanceDashboard = toFinanceDashboard({
  period: 'today',
  fromUtc: '2026-12-23T21:00:00Z',
  toUtc: '2026-12-24T10:15:00Z',
  generatedAtUtc: '2026-12-24T10:15:00Z',
  money: {
    completedTrips: 142, fareHalalas: 4260000, fareExcludingVatHalalas: 3704348, vatHalalas: 555652,
    commissionHalalas: 740870, driverNetHalalas: 2963478,
  },
  byPaymentMethod: [
    { paymentMethodKey: 'cash', completedTrips: 80, fareHalalas: 2400000, commissionHalalas: 417391, driverNetHalalas: 1669566 },
    { paymentMethodKey: 'transfer', completedTrips: 22, fareHalalas: 660000, commissionHalalas: 114783, driverNetHalalas: 459130 },
    { paymentMethodKey: 'card', completedTrips: 40, fareHalalas: 1200000, commissionHalalas: 208696, driverNetHalalas: 834782 },
  ],
  ledger: { owedByDriversHalalas: 150000, driversOwing: 12, owedToDriversHalalas: 980000, driversOwed: 34 },
  riderDebts: { openAmountHalalas: 75000, openCount: 9, byReason: [{ reasonKey: 'trip_balance', amountHalalas: 45000, count: 5 }] },
  electronicPayments: { paidHalalas: 320000, paidCount: 28, pendingHalalas: 15000, pendingCount: 3, failedHalalas: 8000, failedCount: 2 },
});

describe('RideFinanceComponent (TAS-3724, A-024)', () => {
  let api: jasmine.SpyObj<RideFinanceApi>;

  async function open(url = '/finance'): Promise<{ harness: RouterTestingHarness; component: RideFinanceComponent; el: HTMLElement }> {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideNoopAnimations(),
        provideRouter([
          { path: 'finance', component: RideFinanceComponent },
          { path: 'financial-reports', children: [] },
        ]),
        { provide: RideFinanceApi, useValue: api },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl(url, RideFinanceComponent);
    harness.detectChanges();
    return { harness, component, el: harness.routeNativeElement as HTMLElement };
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<RideFinanceApi>('RideFinanceApi', ['dashboard', 'exportCsv', 'options']);
    api.dashboard.and.returnValue(of(DATA));
  });

  it('opens on today and shows Lfeen commission in riyals with where the fare went', async () => {
    const { component, el } = await open();
    expect(api.dashboard).toHaveBeenCalledWith({ period: 'today' });
    expect(component.status()).toBe('ready');
    expect(el.querySelector('.rf-hero-value')?.textContent).toContain('7,408.70');
    expect(el.querySelectorAll('.rf-comp-bar span').length).toBe(3);
    // Shares from the relay split: commission 17.4%, average rate 20.0% of the fare before VAT.
    expect(component.figures()?.commissionShare).toBe(17.4);
    expect(component.figures()?.averageCommissionRate).toBe(20);
    expect(el.querySelectorAll('.rf-table tbody tr').length).toBe(3);
  });

  it('shows the ledgers net position and the paid rate of the links', async () => {
    const { component, el } = await open();
    expect(component.ledgerNet()).toEqual({ abs: 830000, key: 'lfeenOwes' });
    expect(el.querySelector('.rf-net-value')?.textContent).toContain('8,300.00');
    expect(el.querySelector('.rf-ring .rf-donut-center b')?.textContent?.trim()).toBe('84.8%');
  });

  it('TAS-3889: shows the relay\'s average rate, paid rate and ledger net when it sends them', async () => {
    api.dashboard.and.returnValue(of(toFinanceDashboard({
      ...JSON.parse(JSON.stringify(DATA)),
      money: { ...DATA.money, averageCommissionPercent: 19.9 },
      ledger: { ...DATA.ledger, netHalalas: -5000 },
      electronicPayments: { ...DATA.electronicPayments, paidRatePercent: 80 },
    })));
    const { component, el } = await open();
    expect(component.figures()?.averageCommissionRate).toBe(19.9);
    expect(el.querySelector('.rf-ring .rf-donut-center b')?.textContent?.trim()).toBe('80.0%');
    expect(component.ledgerNet()).toEqual({ abs: 5000, key: 'driversOwe' });
  });

  it('reads the period from the URL', async () => {
    await open('/finance?period=week');
    expect(api.dashboard).toHaveBeenCalledWith({ period: 'week' });
  });

  it('sends a custom range only once both days are in the URL', async () => {
    const { component } = await open('/finance?period=custom');
    expect(api.dashboard).not.toHaveBeenCalled();
    expect(component.query().period).toBe('custom');
  });

  it('sends a custom range from the URL', async () => {
    await open('/finance?period=custom&from=2026-12-01&to=2026-12-22');
    expect(api.dashboard).toHaveBeenCalledWith({ period: 'custom', from: '2026-12-01', to: '2026-12-22' });
  });

  it('ignores an unknown period in the URL and uses today', async () => {
    await open('/finance?period=bogus');
    expect(api.dashboard).toHaveBeenCalledWith({ period: 'today' });
  });

  it('changes the period from the buttons (and keeps it in the URL)', async () => {
    const { harness, el } = await open();
    const week = Array.from(el.querySelectorAll<HTMLButtonElement>('.rf-seg button'))[1];
    week.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(api.dashboard).toHaveBeenCalledWith({ period: 'week' });
    expect(week.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows "Ride isn\'t set up" for RIDE_ADMIN_NOT_CONFIGURED', async () => {
    api.dashboard.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } })));
    const { component, el } = await open();
    expect(component.status()).toBe('unavailable');
    expect(el.querySelector('.rd-blocker h2')?.textContent).toContain('d3.ride.finance.blocker.unavailable.title');
  });

  it('names the missing permission on 403', async () => {
    api.dashboard.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 })));
    const { component, el } = await open();
    expect(component.status()).toBe('forbidden');
    expect(el.querySelector('.rf-perm')?.textContent).toContain('RideFinance.View');
  });

  it('offers a retry after a server error, and the retry loads again', async () => {
    api.dashboard.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    const { harness, component, el } = await open();
    expect(component.status()).toBe('error');
    api.dashboard.and.returnValue(of(DATA));
    (el.querySelector('.rd-blocker .rd-btn') as HTMLButtonElement).click();
    harness.detectChanges();
    expect(component.status()).toBe('ready');
  });

  it('shows a period without completed trips as zeros and "—", never NaN', async () => {
    api.dashboard.and.returnValue(of(toFinanceDashboard({ period: 'today' })));
    const { component, el } = await open();
    expect(component.isEmpty()).toBeTrue();
    expect(el.querySelector('.rf-hero-value')?.textContent).toContain('0.00');
    expect(el.querySelector('.rf-empty')).not.toBeNull();
    expect(el.textContent).not.toContain('NaN');
    expect(el.querySelector('.rf-ring .rf-donut-center b')?.textContent?.trim()).toBe('—');
  });

  it('links each "needs attention" card to the matching report', async () => {
    const { el } = await open();
    const hrefs = Array.from(el.querySelectorAll<HTMLAnchorElement>('.rf-attn-item')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/financial-reports?report=ledger', '/financial-reports?report=payments', '/financial-reports?report=rider-debts']);
  });
});
