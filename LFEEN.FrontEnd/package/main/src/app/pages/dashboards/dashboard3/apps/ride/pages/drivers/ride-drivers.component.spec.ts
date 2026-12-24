import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { delay, map } from 'rxjs/operators';
import { RideLiveDriver, RideLivePage } from '../../interfaces/ride-live-drivers.model';
import { RideLiveDriversApi } from '../../services/ride-live-drivers.service';
import { RideDriversApi, RideDriversLocalService, RideDriversQueue } from '../../services/ride-drivers.service';
import { RideDriversComponent, readState } from './ride-drivers.component';

/** The local source answers after 300 ms. */
const WAIT = 350;

/** TAS-3849: drivers/live: d-1005 available, d-1006 on a trip, d-1011 busy without a trip; all in Riyadh. */
function livePage(): RideLivePage {
  const driver = (driverId: string, availability: 'online' | 'busy', currentTripId: string | null = null) =>
    ({ driverId, availability, currentTripId, isStale: false, zoneCode: 'riyadh' }) as RideLiveDriver;
  return {
    summary: { total: 3, online: 1, busy: 2, stale: 0, noLocation: 0, outsideZones: 0,
      zones: [{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', online: 1, busy: 2 }] },
    items: [driver('d-1005', 'online'), driver('d-1006', 'busy', 't-88231'), driver('d-1011', 'busy')],
    pageNumber: 1, pageSize: 200, totalCount: 3, totalPages: 1, isCapped: false, locationsAvailable: true,
    staleAfterSeconds: 30, generatedAtUtc: '2026-12-23T08:00:00Z',
  };
}

describe('RideDriversComponent (TAS-3518)', () => {
  let fixture: ComponentFixture<RideDriversComponent>;
  let component: RideDriversComponent;
  let api: RideDriversLocalService;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let navigate: jasmine.Spy;
  let liveApi: { status: jasmine.Spy; live: jasmine.Spy };

  beforeEach(() => {
    liveApi = { status: jasmine.createSpy('status'), live: jasmine.createSpy('live').and.callFake(() => of(livePage()).pipe(delay(300))) };
  });

  const el = (): HTMLElement => fixture.nativeElement;
  // Approval cards, or the captains table's rows (TAS-3849).
  const rows = () => Array.from(el().querySelectorAll('.rdl-list .rdl-item:not(.is-skeleton), .rdl-table .rdl-row'));

  function setup(
    params: Record<string, string> = {},
    prepare?: (api: RideDriversLocalService) => void,
    view: 'approvals' | 'captains' = 'approvals',
    beforeCreate?: () => void,
  ) {
    query = new BehaviorSubject(convertToParamMap(params));
    api = new RideDriversLocalService();
    prepare?.(api);
    navigate = jasmine.createSpy('navigate').and.callFake((commands: unknown[], extras: any) => {
      if (Array.isArray(commands) && commands.length === 0) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(extras?.queryParams ?? {})) if (v !== null && v !== undefined) next[k] = String(v);
        query.next(convertToParamMap(next));
      }
      return Promise.resolve(true);
    });

    TestBed.configureTestingModule({
      imports: [RideDriversComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideDriversApi, useValue: api },
        { provide: RideLiveDriversApi, useValue: liveApi },
        { provide: ActivatedRoute, useValue: { queryParamMap: query, snapshot: { data: { driversView: view } } } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    beforeCreate?.();
    fixture = TestBed.createComponent(RideDriversComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(WAIT); // status
    fixture.detectChanges();
    tick(WAIT); // list + counts
    fixture.detectChanges();
  }

  it('opens on the requests waiting for review with 2 requests: status + the list', fakeAsync(() => {
    const status = spyOn(RideDriversLocalService.prototype, 'status').and.callThrough();
    const list = spyOn(RideDriversLocalService.prototype, 'list').and.callThrough();
    setup();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.state()).toEqual({ view: 'approvals', filter: 'pending_review', q: '', page: 1 });
    expect(rows().length).toBe(3);
    expect(status).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1); // no counting from the frontend
    expect(el().querySelector('.rdl-tab[aria-selected="true"]')?.getAttribute('data-filter')).toBe('pending_review');
    // Without counts from the relay, no tab shows a number (all alike).
    expect(el().querySelectorAll('.rdl-tab-count').length).toBe(0);
    flush();
  }));

  it('filters with a tab and keeps the filter in the URL (one request)', fakeAsync(() => {
    const list = spyOn(RideDriversLocalService.prototype, 'list').and.callThrough();
    setup();
    (el().querySelector('[data-filter="rejected"]') as HTMLElement).click();
    tick(WAIT);
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: jasmine.objectContaining({ status: 'rejected' }), replaceUrl: true }));
    expect(component.state().filter).toBe('rejected');
    expect(rows().length).toBe(1);
    expect(list).toHaveBeenCalledTimes(2);
    expect(el().querySelectorAll('.rdl-tab-count').length).toBe(0);
    flush();
  }));

  it('uses every status count when the relay sends them with the list', fakeAsync(() => {
    setup({}, (a) => {
      const real = a.list.bind(a);
      spyOn(a, 'list').and.callFake((q) => real(q).pipe(map((p) => ({ ...p, counts: { pending_review: 3, rejected: 7, renewal_pending: 5, onboarding: 14 } }))));
    });
    expect(component.count('onboarding')).toBe('14');
    expect(el().querySelectorAll('.rdl-tab-count').length).toBe(4);
    flush();
  }));

  it('shows each captain as a card and adds the next page with "Show more"', fakeAsync(() => {
    const item = (i: number) => ({
      driverId: `d${i}`, name: `كابتن ${i}`, nameAr: `كابتن ${i}`, nameEn: null, identityVerified: i !== 3,
      statusKey: 'pending_review', plateNumber: `ا ب ${i}`, vehicleLabel: null, atUtc: null, renewalPending: false,
      cityZoneCode: null, documentsPercent: null,
    });
    const page = (n: number, from: number, count: number) => of({
      items: Array.from({ length: count }, (_, k) => item(from + k)), totalCount: 25, pageNumber: n, pageSize: 20, counts: null,
    });
    let list!: jasmine.Spy;
    setup({}, (a) => {
      list = spyOn(a, 'list').and.callFake((q) => (q.pageNumber === 1 ? page(1, 1, 20) : page(2, 21, 5)));
    });
    expect(rows().length).toBe(20);
    // The unverified captain is flagged; the first card's button is the dark one.
    expect(rows()[2].querySelector('.rd-pill.is-warn')).not.toBeNull();
    expect(rows()[0].querySelector('.rdl-open.rd-btn-ghost')).toBeNull();
    expect(rows()[1].querySelector('.rdl-open.rd-btn-ghost')).not.toBeNull();
    (el().querySelector('.rdl-more') as HTMLElement).click();
    fixture.detectChanges();
    expect(list.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ pageNumber: 2, status: 'pending_review' }));
    expect(rows().length).toBe(25);
    expect(el().querySelector('.rdl-more')).toBeNull(); // all 25 shown
    expect(TestBed.inject(RideDriversQueue).neighbors('d20').next).toBe('d21'); // the queue grows too
    flush();
  }));

  it('shows the status only in tabs that mix statuses', fakeAsync(() => {
    setup({ status: 'all' }, undefined, 'captains');
    expect(component.showStatus()).toBeTrue();
    expect(rows()[0].querySelector('.rd-pill')).not.toBeNull();
    flush();
    discardPeriodicTasks(); // the captains view refreshes drivers/live every 15 s
  }));

  it('asks the relay for its status once per session', fakeAsync(() => {
    const status = spyOn(RideDriversLocalService.prototype, 'status').and.callThrough();
    setup({}, undefined, 'approvals', () => (TestBed.inject(RideDriversQueue).serviceOk = true));
    expect(status).not.toHaveBeenCalled();
    expect(rows().length).toBe(3);
    flush();
  }));

  it('opens the captains page (its own sidebar item) on approved', fakeAsync(() => {
    setup({}, undefined, 'captains');
    expect(component.state()).toEqual(jasmine.objectContaining({ view: 'captains', filter: 'approved' }));
    expect(el().querySelectorAll('.rdl-tabs [role="tab"]').length).toBe(4);
    expect(rows().length).toBe(4); // d-1005, d-1006 and the two with a car change (TAS-3560)
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: captains view is a table with the live summary, city, documents and connection', fakeAsync(() => {
    const live = liveApi.live;
    setup({}, undefined, 'captains');
    tick(WAIT);
    fixture.detectChanges();
    expect(el().querySelector('.rdl-table')).not.toBeNull();
    expect(el().querySelectorAll('.rdl-kpi').length).toBe(4);
    expect(el().querySelector('.rdl-kpi-value')?.textContent?.trim()).toBe('3'); // 1 available + 2 busy
    const row = (id: string) => rows()[component.rows().findIndex((r) => r.driverId === id)];
    expect(row('d-1005').querySelector('.rdl-live')?.getAttribute('data-live')).toBe('online');
    expect(row('d-1006').querySelector('.rdl-live')?.getAttribute('data-live')).toBe('trip'); // busy with a trip id
    expect(row('d-1011').querySelector('.rdl-live')?.getAttribute('data-live')).toBe('busy'); // busy, no trip
    expect(component.onTrip()).toBe(1);
    expect(row('d-1010').querySelector('.rdl-live')?.getAttribute('data-live')).toBe('offline');
    expect(row('d-1005').textContent).toContain('الرياض'); // cityZoneCode → the zone's name
    expect(row('d-1005').querySelector('.rdl-docs-pct')).not.toBeNull();
    // Refreshed every 15 s.
    expect(live).toHaveBeenCalledTimes(1);
    tick(15_000);
    expect(live).toHaveBeenCalledTimes(2);
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: hides the live parts when drivers/live fails, and approvals never ask for it', fakeAsync(() => {
    liveApi.live.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 })));
    setup({}, undefined, 'captains');
    tick(WAIT);
    fixture.detectChanges();
    expect(component.live()).toBeNull();
    expect(el().querySelector('.rdl-kpis')).toBeNull();
    expect(rows()[0].querySelector('.rdl-live')).toBeNull();
    expect(rows().length).toBe(4);
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: the approvals view keeps its cards and asks nothing of drivers/live', fakeAsync(() => {
    const live = liveApi.live;
    setup();
    expect(el().querySelector('.rdl-table')).toBeNull();
    expect(live).not.toHaveBeenCalled();
    flush();
  }));

  it('TAS-3560: lists the car requests in their own approvals tab, kept in the URL', fakeAsync(() => {
    const list = spyOn(RideDriversLocalService.prototype, 'list').and.callThrough();
    setup();
    expect(el().querySelectorAll('.rdl-tabs [role="tab"]').length).toBe(5);
    (el().querySelector('[data-filter="vehicle_change_pending"]') as HTMLElement).click();
    tick(WAIT);
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: jasmine.objectContaining({ status: 'vehicle_change_pending' }) }));
    expect(list.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ status: 'vehicle_change_pending' }));
    expect(rows().length).toBe(2);
    expect(TestBed.inject(RideDriversQueue).filter()).toBe('vehicle_change_pending');
    expect(readState(convertToParamMap({ status: 'vehicle_change_pending' }), 'approvals').filter).toBe('vehicle_change_pending');
    expect(readState(convertToParamMap({ status: 'vehicle_change_pending' }), 'captains').filter).toBe('approved');
    flush();
  }));

  it('searches by name or plate after a short pause, back to page 1', fakeAsync(() => {
    setup({ status: 'all' }, undefined, 'captains');
    component.onSearch('7781');
    tick(100);
    expect(component.state().q).toBe('');
    tick(300);
    tick(WAIT);
    fixture.detectChanges();
    expect(component.state().q).toBe('7781');
    expect(rows().length).toBe(1);
    flush();
    discardPeriodicTasks();
  }));

  it('shows the empty search state and clears it', fakeAsync(() => {
    setup({ q: 'لا أحد' });
    expect(rows().length).toBe(0);
    expect(el().querySelector('.rdl-empty')).not.toBeNull();
    component.clearSearch();
    tick(WAIT);
    fixture.detectChanges();
    expect(rows().length).toBe(3);
    flush();
  }));

  it('opens a captain relative to the list and remembers the queue', fakeAsync(() => {
    setup();
    (rows()[0].querySelector('button') as HTMLElement).click();
    expect(navigate).toHaveBeenCalledWith(['d-1001'], jasmine.objectContaining({ relativeTo: jasmine.anything() }));
    const queue = TestBed.inject(RideDriversQueue);
    expect(queue.neighbors('d-1001').next).toBe('d-1002');
    flush();
  }));

  it('falls back to the view\'s first filter for an unknown status in the URL', () => {
    expect(readState(convertToParamMap({ status: 'pending_review', page: '-3' }), 'captains')).toEqual({ view: 'captains', filter: 'approved', q: '', page: 1 });
    expect(readState(convertToParamMap({ status: 'renewal_pending' }), 'approvals').filter).toBe('renewal_pending');
  });

  it('shows the unavailable state when Ride says it is off', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'status').and.returnValue(of({ enabled: false })));
    expect(component.status()).toBe('unavailable');
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    expect(el().querySelector('.rdl-cards')).toBeNull();
    flush();
  }));

  it('BUG-4664: the relative time takes the plural form of its number (ar and en)', fakeAsync(() => {
    setup();
    const translate = TestBed.inject(TranslateService);
    // As in src/assets/i18n/ar.json and en.json.
    translate.setTranslation('ar', { d3: { ride: { drivers: { time: {
      minutes: { one: 'قبل دقيقة', two: 'قبل دقيقتين', few: 'قبل {{count}} دقائق', many: 'قبل {{count}} دقيقة', other: 'قبل {{count}} دقيقة' },
      hours: { one: 'قبل ساعة', two: 'قبل ساعتين', few: 'قبل {{count}} ساعات', many: 'قبل {{count}} ساعة', other: 'قبل {{count}} ساعة' },
      days: { one: 'قبل يوم', two: 'قبل يومين', few: 'قبل {{count}} أيام', many: 'قبل {{count}} يومًا', other: 'قبل {{count}} يوم' },
    } } } } });
    translate.setTranslation('en', { d3: { ride: { drivers: { time: {
      minutes: { one: '1 min ago', other: '{{count}} min ago' },
      hours: { one: '1 hour ago', other: '{{count}} hours ago' },
      days: { one: '1 day ago', other: '{{count}} days ago' },
    } } } } });
    const before = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

    translate.use('ar');
    expect(component.ago(before(1))).toBe('قبل دقيقة');
    expect(component.ago(before(5))).toBe('قبل 5 دقائق');
    expect(component.ago(before(60))).toBe('قبل ساعة');
    expect(component.ago(before(120))).toBe('قبل ساعتين');
    expect(component.ago(before(180))).toBe('قبل 3 ساعات');
    expect(component.ago(before(11 * 60))).toBe('قبل 11 ساعة');
    expect(component.ago(before(48 * 60))).toBe('قبل يومين');
    expect(component.ago(before(5 * 24 * 60))).toBe('قبل 5 أيام');

    translate.use('en');
    expect(component.ago(before(60))).toBe('1 hour ago');
    expect(component.ago(before(120))).toBe('2 hours ago');
    expect(component.ago(before(48 * 60))).toBe('2 days ago');
    flush();
    discardPeriodicTasks();
  }));

  it('shows the no-permission state on 403', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'status').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(component.status()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker button')).toBeNull();
    flush();
    discardPeriodicTasks();
  }));
});
