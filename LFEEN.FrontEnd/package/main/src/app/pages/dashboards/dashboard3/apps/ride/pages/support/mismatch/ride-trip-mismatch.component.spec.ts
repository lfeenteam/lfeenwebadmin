import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { AdminNotification } from '../../../../../interfaces/admin-notification.model';
import { iconOf, routeFor, severityOf } from '../../../../../pages-d3/notifications/notification-presentation';
import { RideMismatchPage, RideMismatchQuery } from '../../../interfaces/ride-trip-mismatch.model';
import { RideTripMismatchApi, RideTripMismatchHttpService } from '../../../services/ride-trip-mismatch.service';
import { toDriverDetail } from '../../../utils/ride-drivers-normalize';
import { parseRideMismatchError } from '../../../utils/ride-trip-mismatch-errors';
import { toDriverMismatchSummary, toMismatchPage, toMismatchReport } from '../../../utils/ride-trip-mismatch-normalize';
import { isMismatchSystem } from '../../drivers/review/ride-driver-review.component';
import { readSupportSection } from '../ride-support.component';
import { RideTripMismatchComponent, mismatchRangeDays, readMismatchState } from './ride-trip-mismatch.component';

const DRIVER = 'b2755b0b-2972-4b09-93cd-07547ddddfa9';

function report(over: Record<string, unknown> = {}) {
  return {
    reportId: '5b1b2b7a-9e3a-4c7e-9f0a-1a2b3c4d5e6f', tripId: 'ca9b7316-2472-45b1-ab06-32ad8ffa34d4', driverId: DRIVER,
    driverName: 'محمد أحمد', plateNumber: 'ABC 1234', riderFirstName: 'سارة', items: ['plate', 'captain'], note: 'سيارة مختلفة',
    tripStatusAtReport: 'arrived', reportedAtUtc: '2026-12-22T10:15:00Z', suspendedDriver: false, ...over,
  };
}

describe('Trip mismatch reports: reading the relay (TAS-3734)', () => {
  it('reads a row as the guide gives it, keeping known items only', () => {
    const r = toMismatchReport(report({ items: ['PLATE', 'captain', 'wheels', 'plate'], suspendedDriver: true }))!;
    expect(r.items).toEqual(['plate', 'captain']);
    expect(r.suspendedDriver).toBeTrue();
    expect(r.riderFirstName).toBe('سارة');
    expect(r.tripStatusAtReport).toBe('arrived');
    expect(toMismatchReport({ tripId: 'x' })).toBeNull();
  });

  it('reads the page (also wrapped in data) and keeps missing fields safe', () => {
    const page = toMismatchPage({ data: { items: [report(), {}], totalCount: 41, pageNumber: 2, pageSize: 20 } }, { pageNumber: 1, pageSize: 20 });
    expect(page.items.length).toBe(1);
    expect(page.totalPages).toBe(3);
    expect(page.pageNumber).toBe(2);
    expect(toMismatchPage(null, { pageNumber: 1, pageSize: 20 })).toEqual({ items: [], totalCount: 0, pageNumber: 1, pageSize: 20, totalPages: 1 });
  });

  it('the captain details carry the summary; an older relay without it gives null', () => {
    expect(toDriverMismatchSummary({ reportsLast30Days: 3, distinctRidersLast30Days: '2' })).toEqual({ reportsLast30Days: 3, distinctRidersLast30Days: 2 });
    expect(toDriverDetail({ driverId: 'd1', mismatchReports: { reportsLast30Days: 4, distinctRidersLast30Days: 3 } }, 'd1').mismatchReports)
      .toEqual({ reportsLast30Days: 4, distinctRidersLast30Days: 3 });
    expect(toDriverDetail({ driverId: 'd1' }, 'd1').mismatchReports).toBeNull();
  });

  it('the automatic suspension is told apart by its reviewer only', () => {
    expect(isMismatchSystem('system:mismatch-reports')).toBeTrue();
    expect(isMismatchSystem(' SYSTEM:mismatch-reports ')).toBeTrue();
    expect(isMismatchSystem('Super Admin')).toBeFalse();
    expect(isMismatchSystem(null)).toBeFalse();
  });

  it('errors: a bad filter shows under the filters with the API words; Ride off and 403 block the tab', () => {
    const bad = parseRideMismatchError(new HttpErrorResponse({ status: 400, error: { errorCode: 'TRIP_MISMATCH_REPORTS_FILTER_INVALID', message: 'فلتر غير معروف.' } }));
    expect(bad.target).toBe('filter');
    expect(bad.apiMessage).toBe('فلتر غير معروف.');
    expect(parseRideMismatchError(new HttpErrorResponse({ status: 400, error: { errorCode: 'VALIDATION_ERROR' } })).target).toBe('filter');
    expect(parseRideMismatchError(new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } })).target).toBe('unavailable');
    expect(parseRideMismatchError(new HttpErrorResponse({ status: 403 })).target).toBe('forbidden');
    expect(parseRideMismatchError(new HttpErrorResponse({ status: 500 })).target).toBe('general');
  });
});

describe('Trip mismatch reports: the URL (TAS-3734)', () => {
  it('reads the tab, dropping a day or a captain id the API would refuse', () => {
    expect(readSupportSection({ tab: 'mismatch' })).toBe('mismatch');
    expect(readSupportSection({ tab: 'disputes' })).toBe('disputes');
    expect(readSupportSection({ tab: 'nope' })).toBe('cases');
    expect(readMismatchState({})).toEqual({ from: null, to: null, driverId: null, suspendedOnly: false, page: 1, report: null });
    expect(readMismatchState({ from: '2026-12-01', to: '2026-02-30', driverId: 'not-a-guid', suspended: '1', page: '3', report: 'r1' }))
      .toEqual({ from: '2026-12-01', to: null, driverId: null, suspendedOnly: true, page: 3, report: 'r1' });
    expect(readMismatchState({ driverId: DRIVER }).driverId).toBe(DRIVER);
  });

  it('counts the period inclusively', () => {
    expect(mismatchRangeDays('2026-12-01', '2026-12-01')).toBe(1);
    expect(mismatchRangeDays('2026-12-02', '2026-12-01')).toBe(0);
    expect(mismatchRangeDays('2026-01-01', null)).toBeNull();
  });
});

describe('RideTripMismatchHttpService (TAS-3734)', () => {
  it('sends only the filters that are set, to the relay', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), RideTripMismatchHttpService] });
    const svc = TestBed.inject(RideTripMismatchHttpService);
    const http = TestBed.inject(HttpTestingController);
    let got: RideMismatchPage | null = null;
    svc.list({ from: '2026-12-01', to: null, driverId: DRIVER, suspendedOnly: true, pageNumber: 2, pageSize: 20 }).subscribe((p) => (got = p));
    const req = http.expectOne((r) => r.url.endsWith('/api/admin/ride/trip-mismatch-reports'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('from')).toBe('2026-12-01');
    expect(req.request.params.has('to')).toBeFalse();
    expect(req.request.params.get('driverId')).toBe(DRIVER);
    expect(req.request.params.get('suspendedOnly')).toBe('true');
    expect(req.request.params.get('pageNumber')).toBe('2');
    req.flush({ items: [report()], totalCount: 1, pageNumber: 2, pageSize: 20, totalPages: 1 });
    expect(got!.items[0].plateNumber).toBe('ABC 1234');
    http.verify();
  });
});

describe('RideTripMismatchComponent: the tab (TAS-3734)', () => {
  let fixture: ComponentFixture<RideTripMismatchComponent>;
  let navigate: jasmine.Spy;
  let list: jasmine.Spy<(q: RideMismatchQuery) => Observable<RideMismatchPage>>;
  const el = (): HTMLElement => fixture.nativeElement;
  const page = (items: unknown[]): RideMismatchPage => toMismatchPage({ items, totalCount: items.length }, { pageNumber: 1, pageSize: 20 });

  function setup(params: Record<string, string> = {}, answer: Observable<RideMismatchPage> = of(page([report({ suspendedDriver: true }), report({ reportId: 'r2', note: null, items: ['vehicle'] })]))) {
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    list = jasmine.createSpy('list').and.returnValue(answer);
    TestBed.configureTestingModule({
      imports: [RideTripMismatchComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideTripMismatchApi, useValue: { list } },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject(params) } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(RideTripMismatchComponent);
    fixture.detectChanges();
  }

  it('lists the reports, marking the one that suspended the captain; no full rider name anywhere', fakeAsync(() => {
    setup();
    const rows = el().querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].classList).toContain('is-suspended');
    expect(rows[0].querySelector('.rtm-suspended')).not.toBeNull();
    expect(rows[1].querySelector('.rtm-suspended')).toBeNull();
    expect(rows[0].querySelectorAll('.rtm-item').length).toBe(2);
    expect(rows[0].textContent).toContain('ABC 1234');
    expect(list.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ suspendedOnly: false, driverId: null, pageNumber: 1, pageSize: 20 }));
    discardPeriodicTasks();
  }));

  it('passes the URL filters to the API and shows the captain chip', fakeAsync(() => {
    setup({ driverId: DRIVER, suspended: '1', from: '2026-12-01', to: '2026-12-22' });
    expect(list.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ driverId: DRIVER, suspendedOnly: true, from: '2026-12-01', to: '2026-12-22' }));
    expect(el().querySelector('.rtm-chip')).not.toBeNull();
    el().querySelector<HTMLButtonElement>('.rtm-chip-x')!.click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { driverId: null, page: null, report: null }, queryParamsHandling: 'merge' }));
    discardPeriodicTasks();
  }));

  it('"suspended only" goes into the URL', fakeAsync(() => {
    setup();
    const box = el().querySelector<HTMLInputElement>('.rtm-check input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { suspended: '1', page: null, report: null } }));
    discardPeriodicTasks();
  }));

  it('a start after the end is refused on the page, without a request', fakeAsync(() => {
    setup({ from: '2026-12-20', to: '2026-12-01' });
    expect(list).not.toHaveBeenCalled();
    expect(el().querySelector('.rtm-filter-error')).not.toBeNull();
    expect(el().querySelector('tbody')).toBeNull();
    discardPeriodicTasks();
  }));

  it('a 400 from the API shows its own words under the filters', fakeAsync(() => {
    setup({}, throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'TRIP_MISMATCH_REPORTS_FILTER_INVALID', message: 'فلتر غير معروف.' } })));
    expect(el().querySelector('.rtm-filter-error')!.textContent).toContain('فلتر غير معروف.');
    discardPeriodicTasks();
  }));

  it('Ride off blocks the tab with a retry', fakeAsync(() => {
    setup({}, throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } })));
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    expect(el().querySelector('.rd-blocker button')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('an empty answer (e.g. an unknown captain) is not an error', fakeAsync(() => {
    setup({ driverId: DRIVER }, of(page([])));
    expect(el().querySelector('.rs-empty')).not.toBeNull();
    expect(el().querySelector('.rd-blocker')).toBeNull();
    discardPeriodicTasks();
  }));

  it('the captain and the trip open their pages; the notification\'s report is marked', fakeAsync(() => {
    setup({ report: '5b1b2b7a-9e3a-4c7e-9f0a-1a2b3c4d5e6f' });
    expect(el().querySelector('tbody tr')!.classList).toContain('is-focus');
    const [trip, captain] = Array.from(el().querySelectorAll<HTMLButtonElement>('tbody tr:first-child .rtm-link'));
    captain.click();
    expect(navigate.calls.mostRecent().args[0]).toEqual(['../captains', DRIVER]);
    trip.click();
    expect(navigate.calls.mostRecent().args[0]).toEqual(['../trips', 'ca9b7316-2472-45b1-ab06-32ad8ffa34d4']);
    discardPeriodicTasks();
  }));

  describe('BUG-5092: the count under the table takes its plural form', () => {
    // As in src/assets/i18n/en.json and ar.json.
    const TOTAL = {
      en: { zero: 'No reports', one: '{{count}} report', other: '{{count}} reports' },
      ar: { zero: 'لا توجد بلاغات', one: 'بلاغ واحد', two: 'بلاغان', few: '{{count}} بلاغات', many: '{{count}} بلاغًا', other: '{{count}} بلاغ' },
    };
    const CASES: Array<[lang: 'en' | 'ar', count: number, text: string]> = [
      ['en', 0, 'No reports'], ['en', 1, '1 report'], ['en', 2, '2 reports'], ['en', 41, '41 reports'],
      ['ar', 0, 'لا توجد بلاغات'], ['ar', 1, 'بلاغ واحد'], ['ar', 2, 'بلاغان'], ['ar', 3, '3 بلاغات'],
      ['ar', 11, '11 بلاغًا'], ['ar', 100, '100 بلاغ'],
    ];

    for (const [lang, count, text] of CASES) {
      it(`${lang} ${count} → «${text}»`, fakeAsync(() => {
        const items = count ? [report()] : [];
        setup({}, of(toMismatchPage({ items, totalCount: count }, { pageNumber: 1, pageSize: 20 })));
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(lang, { d3: { ride: { support: { mismatch: { order: lang === 'en' ? 'Newest first' : 'الأحدث أولًا', total: TOTAL[lang] } } } } });
        translate.use(lang);
        fixture.detectChanges();
        const foot = el().querySelector('.rs-foot span')!.textContent!.replace(/\s+/g, ' ').trim();
        expect(foot).toContain(`· ${text}`);
        expect(foot).not.toContain('{{count}}');
        expect(foot).not.toContain('d3.ride.support.mismatch.total');
        discardPeriodicTasks();
      }));
    }
  });
});

describe('RideTripMismatchReported notification (TAS-3734)', () => {
  it('has its own look and opens the mismatch tab on the report', () => {
    expect(iconOf('RideTripMismatchReported')).toBe('car');
    expect(severityOf('RideTripMismatchReported')).toBe('warning');
    const n = { id: 'n1', type: 'RideTripMismatchReported', referenceType: 'TripMismatchReport', referenceId: 'r1' } as AdminNotification;
    expect(routeFor(n)).toEqual({ commands: ['ride', 'support'], queryParams: { tab: 'mismatch', report: 'r1' } });
  });
});
