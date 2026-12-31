import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { delay, map } from 'rxjs/operators';
import { RideDriverListItem } from '../../interfaces/ride-drivers.model';
import { RideLiveDriver, RideLivePage } from '../../interfaces/ride-live-drivers.model';
import { RideLiveDriversApi } from '../../services/ride-live-drivers.service';
import { RideZonesApi } from '../../services/ride-zones.service';
import { RideDriversApi, RideDriversLocalService, RideDriversQueue } from '../../services/ride-drivers.service';
import { RideDriversComponent, countOf, daysUntil, readState } from './ride-drivers.component';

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

/** A list row with nothing but the required fields (an older relay's answer). */
function emptyRow(): RideDriverListItem {
  return {
    driverId: 'x', name: '—', nameAr: null, nameEn: null, identityVerified: null, statusKey: 'approved', plateNumber: null,
    vehicleLabel: null, atUtc: null, renewalPending: false, cityZoneCode: null, documentsPercent: null,
    vehicleMake: null, vehicleModel: null, vehicleYear: null, categoryKey: null, categoryNameAr: null, categoryNameEn: null,
    documentsStatus: null, nearestExpiryDocType: null, nearestExpiresOn: null, nearestExpiresInDays: null,
    phone: null, availability: null, rating: null, tripCount: null,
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
    extraProviders: unknown[] = [],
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
        ...(extraProviders as never[]),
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
    expect(component.state()).toEqual({ view: 'approvals', filter: 'pending_review', q: '', page: 1, zone: null, category: null, docs: null });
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
    // TAS-3829: the car-request tab, left out of this answer, shows 0 like the others.
    expect(el().querySelectorAll('.rdl-tab-count').length).toBe(5);
    flush();
  }));

  it('TAS-3792 / TAS-3829: renewal_pending and the car-change tab left out of counts show 0', fakeAsync(() => {
    setup({}, (a) => {
      const real = a.list.bind(a);
      spyOn(a, 'list').and.callFake((q) => real(q).pipe(map((p) => ({ ...p, counts: { pending_review: 3, approved: 120 } }))));
    });
    const tabCount = (f: string) => el().querySelector(`[data-filter="${f}"] .rdl-tab-count`)?.textContent?.trim() ?? null;
    expect(tabCount('pending_review')).toBe('3');
    expect(tabCount('rejected')).toBe('0');
    expect(tabCount('renewal_pending')).toBe('0');
    expect(tabCount('onboarding')).toBe('0');
    expect(tabCount('vehicle_change_pending')).toBe('0'); // TAS-3829: the relay counts it now
    expect(countOf({}, 'renewal_pending')).toBeNull(); // nothing arrived yet: no numbers at all
    flush();
  }));

  it('TAS-3792: the tab numbers follow the next list answer (after a decision)', fakeAsync(() => {
    let counts: Record<string, number> = { pending_review: 3, rejected: 7 };
    setup({}, (a) => {
      const real = a.list.bind(a);
      spyOn(a, 'list').and.callFake((q) => real(q).pipe(map((p) => ({ ...p, counts: { ...counts } }))));
    });
    expect(component.count('pending_review')).toBe('3');
    counts = { pending_review: 2, rejected: 8 };
    component.retryList();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.count('pending_review')).toBe('2');
    expect(component.count('rejected')).toBe('8');
    flush();
  }));

  // ── TAS-4157: captain · request · time · action ──────────────────────────────
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const H = 3600 * 1000;
  function queueSetup(status: string, items: RideDriverListItem[]) {
    setup({ status }, (a) => {
      spyOn(a, 'list').and.callFake(() => of({ items, totalCount: items.length, pageNumber: 1, pageSize: 20, counts: null }));
    });
  }

  it('TAS-4157: a renewal without the request time shows the last update, never "late"', fakeAsync(() => {
    queueSetup('renewal_pending', [{
      ...emptyRow(), driverId: 'r1', name: 'حسن', nameAr: 'حسن', plateNumber: 'HHH 55555', atUtc: ago(240 * H), renewalPending: true,
      nearestExpiryDocType: 'driving_license', nearestExpiresInDays: 6,
    }]);
    const row = rows()[0];
    expect(el().querySelector('.rdl-queue-head')).not.toBeNull();
    expect(row.querySelector('.rdl-req-title')!.textContent).toContain('d3.ride.drivers.queue.renewal');
    // Unknown sent document: the nearest expiry is offered as such.
    expect(row.querySelector('.rdl-req-sub')!.textContent).toContain('d3.ride.drivers.queue.nearestIn');
    expect(row.querySelector('.rdl-wait small')!.textContent).toContain('d3.ride.drivers.queue.wait.updated');
    expect(row.querySelector('.rdl-wait.is-late')).toBeNull();
    // The plate in two boxes (letters | numbers); the wait as a duration under its label.
    expect(Array.from(row.querySelectorAll('.rdl-plate-box span')).map((s) => s.textContent)).toEqual(['HHH', '55555']);
    expect(component.plateParts('ا ب ج 1234')).toEqual({ letters: 'ا ب ج', digits: '1234' });
    expect(component.plateParts('1234')).toBeNull();
    expect(row.querySelector('.rdl-wait b')!.textContent).toContain('d3.ride.drivers.queue.span.days');
    flush();
  }));

  it('TAS-4157: once the backend sends them, the document, the request time and "late" show', fakeAsync(() => {
    queueSetup('renewal_pending', [{
      ...emptyRow(), driverId: 'r1', name: 'حسن', nameAr: 'حسن', atUtc: ago(240 * H), renewalPending: true,
      requestSubmittedAtUtc: ago(50 * H), renewalDocType: 'driving_license', nearestExpiryDocType: 'driving_license', nearestExpiresInDays: -2,
    }]);
    const row = rows()[0];
    expect(row.querySelector('.rdl-req-title')!.textContent).toContain('d3.ride.drivers.queue.renewalOf');
    expect(row.querySelector('.rdl-req-sub .is-bad')).not.toBeNull();
    expect(row.querySelector('.rdl-wait small')!.textContent).toContain('d3.ride.drivers.queue.wait.waiting');
    expect(row.querySelector('.rdl-wait.is-late .rdl-pulse')).not.toBeNull();
    expect(component.queueSummary()).toEqual(jasmine.objectContaining({ total: 1, late: 1 }));
    flush();
  }));

  it('TAS-4157: sent back / car request: the reason and both cars; the captain\'s tabs are never late', fakeAsync(() => {
    queueSetup('rejected', [{ ...emptyRow(), driverId: 'c1', name: 'سلطان', atUtc: ago(72 * H), returnReason: 'صورة الاستمارة غير واضحة' }]);
    expect(rows()[0].querySelector('.rdl-req-sub')!.textContent).toContain('صورة الاستمارة غير واضحة');
    expect(rows()[0].querySelector('.rdl-wait.is-late')).toBeNull();
    expect(rows()[0].querySelector('.rdl-open.rd-btn-ghost')).not.toBeNull();
    flush();
    TestBed.resetTestingModule();
    queueSetup('vehicle_change_pending', [{
      ...emptyRow(), driverId: 'v1', name: 'بندر', vehicleLabel: 'Toyota Camry 2017', newVehicle: { kind: 'replace', label: 'Hyundai Elantra 2024' },
    }]);
    const sub = rows()[0].querySelector('.rdl-req-sub')!;
    expect(sub.querySelector('.rdl-car-old')!.textContent).toContain('Toyota Camry 2017');
    expect(sub.textContent).toContain('Hyundai Elantra 2024');
    expect(rows()[0].querySelector('.rdl-req-title')!.textContent).toContain('d3.ride.drivers.queue.carReplace');
    flush();
  }));

  it('TAS-4157: adding a car shows only the new car (with its plate), no arrow', fakeAsync(() => {
    queueSetup('vehicle_change_pending', [{
      ...emptyRow(), driverId: 'v1', name: 'بندر', vehicleLabel: 'Toyota Camry 2017',
      newVehicle: { kind: 'add', label: 'Hyundai Elantra 2024', plateNumber: 'ا ب ج 1234' },
    }]);
    const row = rows()[0];
    expect(row.querySelector('.rdl-req-title')!.textContent).toContain('d3.ride.drivers.queue.carAdd');
    const sub = row.querySelector('.rdl-req-sub')!;
    expect(sub.textContent).toContain('Hyundai Elantra 2024 · ا ب ج 1234');
    expect(sub.textContent).not.toContain('Toyota Camry 2017');
    expect(sub.querySelector('.rdl-car-old')).toBeNull();
    flush();
  }));

  it('TAS-4157: a car request without newVehicle still shows the current car and the general title', fakeAsync(() => {
    queueSetup('vehicle_change_pending', [{ ...emptyRow(), driverId: 'v1', name: 'بندر', vehicleLabel: 'Toyota Camry 2017' }]);
    const row = rows()[0];
    expect(row.querySelector('.rdl-req-title')!.textContent).toContain('d3.ride.drivers.queue.carRequest');
    expect(row.querySelector('.rdl-req-sub')!.textContent).toContain('Toyota Camry 2017');
    expect(row.querySelector('.rdl-wait.is-late')).toBeNull();
    flush();
  }));

  it('TAS-4157: a renewal reads the current copy\'s expiry date over the nearest expiry', fakeAsync(() => {
    const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    queueSetup('renewal_pending', [{
      ...emptyRow(), driverId: 'r1', name: 'حسن', atUtc: ago(240 * H), renewalPending: true, requestSubmittedAtUtc: ago(2 * H),
      // The nearest expiry is another document, far away: without the date the row had no detail.
      renewalDocType: 'driving_license', renewalCurrentExpiresOn: inDays(5), nearestExpiryDocType: 'vehicle_insurance', nearestExpiresInDays: 300,
    }]);
    const sub = rows()[0].querySelector('.rdl-req-sub')!;
    expect(sub.textContent).toContain('d3.ride.drivers.queue.expiresIn');
    expect(sub.querySelector('.is-warn')).not.toBeNull();
    expect(rows()[0].querySelector('.rdl-wait.is-late')).toBeNull(); // sent 2 hours ago
    flush();
    // A far current expiry (the test site's 4,368 days) shows no line, only the title.
    TestBed.resetTestingModule();
    queueSetup('renewal_pending', [{
      ...emptyRow(), driverId: 'r1', name: 'حسن', renewalPending: true, renewalDocType: 'driving_license',
      renewalCurrentExpiresOn: inDays(4368), nearestExpiryDocType: 'driving_license', nearestExpiresInDays: 4368,
    }]);
    expect(rows()[0].querySelector('.rdl-req-title')!.textContent).toContain('d3.ride.drivers.queue.renewalOf');
    expect(rows()[0].querySelector('.rdl-req-sub')).toBeNull();
    flush();
  }));

  it('TAS-4157: daysUntil counts calendar days and ignores bad dates', () => {
    const now = new Date(2026, 11, 31, 23, 30);
    expect(daysUntil('2027-01-05', now)).toBe(5);
    expect(daysUntil('2026-12-31', now)).toBe(0);
    expect(daysUntil('2026-12-29T00:00:00Z', now)).toBe(-2);
    expect(daysUntil('غير معروف', now)).toBeNull();
    expect(daysUntil(null, now)).toBeNull();
  });

  it('shows each captain as a card and adds the next page with "Show more"', fakeAsync(() => {
    const item = (i: number): RideDriverListItem => ({
      ...emptyRow(),
      driverId: `d${i}`, name: `كابتن ${i}`, nameAr: `كابتن ${i}`, identityVerified: i !== 3,
      statusKey: 'pending_review', plateNumber: `ا ب ${i}`,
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
    expect(el().querySelectorAll('.rdl-kpis.is-live .rdl-kpi').length).toBe(4);
    expect(el().querySelector('.rdl-kpis.is-live .rdl-kpi-value')?.textContent?.trim()).toBe('3'); // 1 available + 2 busy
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
    expect(el().querySelector('.rdl-kpis.is-live')).toBeNull();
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

  describe('BUG-5261: search stops at the relay\'s 100 characters', () => {
    const long = 'أ'.repeat(101);

    for (const view of ['captains', 'approvals'] as const) {
      it(`${view}: the search box has maxlength 100`, fakeAsync(() => {
        setup({}, undefined, view);
        expect(el().querySelector('#rdl-search')?.getAttribute('maxlength')).toBe('100');
        flush();
        discardPeriodicTasks();
      }));

      it(`${view}: 101 typed or pasted characters ask the list with 100, with no error`, fakeAsync(() => {
        const list = spyOn(RideDriversLocalService.prototype, 'list').and.callThrough();
        setup({}, undefined, view);
        component.onSearch(long);
        expect(component.searchText().length).toBe(100);
        tick(400);
        tick(WAIT);
        fixture.detectChanges();
        expect(component.state().q).toBe('أ'.repeat(100));
        expect(list.calls.mostRecent().args[0].search.length).toBe(100);
        expect(component.listError()).toBeNull();
        flush();
        discardPeriodicTasks();
      }));
    }

    it('a link with ?q= of 101 characters is read as 100', () => {
      expect(readState(convertToParamMap({ q: long }), 'captains').q).toBe('أ'.repeat(100));
      expect(readState(convertToParamMap({ q: long }), 'approvals').q).toBe('أ'.repeat(100));
      // Shorter searches are untouched (trimmed as before).
      expect(readState(convertToParamMap({ q: '  7781 ' }), 'captains').q).toBe('7781');
    });
  });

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
    expect(readState(convertToParamMap({ status: 'pending_review', page: '-3' }), 'captains'))
      .toEqual({ view: 'captains', filter: 'approved', q: '', page: 1, zone: null, category: null, docs: null });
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

  // ── TAS-3849: the rest of the redesign ────────────────────────────────────

  it('TAS-3849: shows the summary cards from drivers/summary (captains only)', fakeAsync(() => {
    const summary = spyOn(RideDriversLocalService.prototype, 'summary').and.callThrough();
    setup({}, undefined, 'captains');
    expect(summary).toHaveBeenCalledTimes(1);
    const cards = el().querySelectorAll('.rdl-kpis.is-summary .rdl-kpi');
    // approved, suspended, expiring, expired, requests.
    expect(cards.length).toBe(5);
    // Local data: 4 approved (d-1005, d-1006, d-1010, d-1011), 1 suspended.
    expect(cards[0].querySelector('.rdl-kpi-value')?.textContent?.trim()).toBe('4');
    expect(cards[1].querySelector('.rdl-kpi-value')?.textContent?.trim()).toBe('1');
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: the approvals view asks nothing of drivers/summary', fakeAsync(() => {
    const summary = spyOn(RideDriversLocalService.prototype, 'summary').and.callThrough();
    setup();
    expect(summary).not.toHaveBeenCalled();
    expect(el().querySelector('.rdl-kpis.is-summary')).toBeNull();
    expect(el().querySelector('.rdl-filters')).toBeNull();
    flush();
  }));

  it('TAS-3849: a failed summary hides its cards only; the list still works', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'summary').and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 }))), 'captains');
    expect(component.summary()).toBeNull();
    expect(el().querySelector('.rdl-kpis.is-summary')).toBeNull();
    expect(rows().length).toBe(4);
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: hides a card the relay sends no number for', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'summary').and.returnValue(of({
      statusCounts: {}, approvedThisMonth: 42, documentsExpiringIn30Days: null, documentsExpiringIn7Days: null,
      documentsExpired: 9, vehicleChangePending: null, renewalPending: null,
    })), 'captains');
    const cards = el().querySelectorAll('.rdl-kpis.is-summary .rdl-kpi');
    expect(cards.length).toBe(1); // expired only: no status counts at all
    expect(cards[0].querySelector('.rdl-kpi-value')?.textContent?.trim()).toBe('9');
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: a status the relay leaves out of statusCounts / counts is 0 (suspended card and tab)', fakeAsync(() => {
    setup({}, (a) => {
      spyOn(a, 'summary').and.returnValue(of({
        statusCounts: { approved: 9, onboarding: 1 }, approvedThisMonth: 3, documentsExpiringIn30Days: 0, documentsExpiringIn7Days: 0,
        documentsExpired: 0, vehicleChangePending: 0, renewalPending: 1,
      }));
      const real = a.list.bind(a);
      spyOn(a, 'list').and.callFake((q) => real(q).pipe(map((p) => ({ ...p, counts: { approved: 9 } }))));
    }, 'captains');
    const values = Array.from(el().querySelectorAll('.rdl-kpis.is-summary .rdl-kpi-value')).map((v) => v.textContent?.trim());
    expect(values).toEqual(['9', '0', '0', '0', '1']); // approved, suspended, expiring, expired, pending
    expect(component.count('suspended')).toBe('0');
    expect(component.count('approved')).toBe('9');
    expect(component.count('closed')).toBe('0'); // TAS-3792: counted, left out = no captains
    expect(component.count('all')).toBeNull(); // not a counted status: stays unknown
    expect(countOf({}, 'suspended')).toBeNull(); // nothing arrived yet
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: the zone / category / documents filters go to the URL and the request', fakeAsync(() => {
    const list = spyOn(RideDriversLocalService.prototype, 'list').and.callThrough();
    setup({}, undefined, 'captains');
    component.setExtraFilter('docs', 'expired');
    tick(WAIT);
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: jasmine.objectContaining({ docs: 'expired' }) }));
    expect(list.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ documents: 'expired' }));
    // d-1006 is not "expired" (its active car is valid); d-1010's insurance expired.
    expect(component.rows().map((r) => r.driverId)).toEqual(['d-1010']);

    component.setExtraFilter('category', 'comfort');
    tick(WAIT);
    fixture.detectChanges();
    expect(list.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ documents: 'expired', category: 'comfort' }));
    expect(rows().length).toBe(0);
    expect(el().querySelector('.rdl-empty')).not.toBeNull();

    component.clearExtraFilters();
    tick(WAIT);
    fixture.detectChanges();
    const last = list.calls.mostRecent().args[0];
    expect(last.documents).toBeUndefined();
    expect(last.category).toBeUndefined();
    expect(rows().length).toBe(4);
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: reads the extra filters from the URL for captains only', () => {
    const p = convertToParamMap({ zone: 'riyadh', category: 'economy', docs: 'expiring' });
    expect(readState(p, 'captains')).toEqual(jasmine.objectContaining({ zone: 'riyadh', category: 'economy', docs: 'expiring' }));
    expect(readState(p, 'approvals')).toEqual(jasmine.objectContaining({ zone: null, category: null, docs: null }));
    expect(readState(convertToParamMap({ docs: 'whatever' }), 'captains').docs).toBeNull();
  });

  it('TAS-3849: the table shows vehicle, category, documents badge and phone; hides the empty rating column', fakeAsync(() => {
    setup({}, undefined, 'captains');
    tick(WAIT);
    fixture.detectChanges();
    const head = Array.from(el().querySelectorAll('.rdl-table thead th')).map((th) => th.getAttribute('data-col'));
    expect(head).toContain('vehicle');
    expect(head).toContain('category');
    expect(head).toContain('documents');
    expect(head).not.toContain('rating'); // no rating / trips in the local list
    const row = (id: string) => rows()[component.rows().findIndex((r) => r.driverId === id)];
    expect(row('d-1005').textContent).toContain('هيونداي إلنترا 2022');
    expect(row('d-1005').querySelector('.rdl-cat')?.textContent?.trim()).toBe('عائلي XL');
    expect(row('d-1005').querySelector('.rdl-phone')).not.toBeNull();
    expect(row('d-1005').querySelector('.rdl-docs-badge')?.classList).toContain('is-ok');
    expect(row('d-1010').querySelector('.rdl-docs-badge')?.classList).toContain('is-bad');
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: shows the rating column once the relay sends a rating', fakeAsync(() => {
    setup({}, (a) => {
      const real = a.list.bind(a);
      spyOn(a, 'list').and.callFake((q) => real(q).pipe(map((p) => ({
        ...p, items: p.items.map((r, i) => (i === 0 ? { ...r, rating: 4.83, tripCount: 1240 } : r)),
      }))));
    }, 'captains');
    expect(el().querySelector('.rdl-table thead th[data-col="rating"]')).not.toBeNull();
    expect(rows()[0].querySelector('.rdl-stars')?.textContent?.trim()).toBe('4.8');
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: trips and pending requests take the plural form of their count (ar / en)', fakeAsync(() => {
    setup({}, (a) => {
      spyOn(a, 'summary').and.returnValue(of({
        statusCounts: { approved: 9 }, approvedThisMonth: 3, documentsExpiringIn30Days: 0, documentsExpiringIn7Days: 0,
        documentsExpired: 0, vehicleChangePending: 0, renewalPending: 1,
      }));
      const real = a.list.bind(a);
      spyOn(a, 'list').and.callFake((q) => real(q).pipe(map((p) => ({
        ...p, items: p.items.map((r, i) => (i === 0 ? { ...r, rating: 4.8, tripCount: 8 } : i === 1 ? { ...r, rating: 3, tripCount: 1 } : r)),
      }))));
    }, 'captains');
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', { d3: { ride: { drivers: { board: {
      trips: { one: 'رحلة واحدة', two: 'رحلتان', few: '{{count}} رحلات', many: '{{count}} رحلة', other: '{{count}} رحلة' },
      sum: {
        renewals: { one: 'تجديد واحد', two: 'تجديدان', few: '{{count}} تجديدات', many: '{{count}} تجديدًا', other: '{{count}} تجديد' },
        cars: { one: 'طلب سيارة واحد', two: 'طلبا سيارة', few: '{{count}} طلبات سيارة', many: '{{count}} طلب سيارة', other: '{{count}} طلب سيارة' },
      },
    } } } } });
    t.setTranslation('en', { d3: { ride: { drivers: { board: {
      trips: { one: '1 trip', other: '{{count}} trips' },
      sum: { renewals: { one: '1 renewal', other: '{{count}} renewals' }, cars: { one: '1 car request', other: '{{count}} car requests' } },
    } } } } });
    const note = () => el().querySelectorAll('.rdl-kpis.is-summary .rdl-kpi-note');
    const trips = (i: number) => rows()[i].querySelector('.rdl-rating .rdl-meta')?.textContent?.trim();

    t.use('ar');
    fixture.detectChanges();
    expect(note()[note().length - 1].textContent?.trim()).toBe('تجديد واحد · 0 طلب سيارة');
    expect(trips(0)).toBe('8 رحلات');
    expect(trips(1)).toBe('رحلة واحدة');

    t.use('en');
    fixture.detectChanges();
    expect(note()[note().length - 1].textContent?.trim()).toBe('1 renewal · 0 car requests');
    expect(trips(0)).toBe('8 trips');
    expect(trips(1)).toBe('1 trip');
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: the documents badge reads the state and the nearest expiry', fakeAsync(() => {
    setup({}, undefined, 'captains');
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', { d3: { ride: { drivers: {
      docs: { driving_license: 'رخصة القيادة' },
      board: { docs: {
        valid: 'سارية',
        expired: { withDoc: '{{doc}} منتهية', noDoc: 'وثيقة منتهية' },
        expiring: { withDoc: '{{doc}} تنتهي قريبًا', noDoc: 'وثيقة تنتهي قريبًا' },
        today: { withDoc: '{{doc}} تنتهي اليوم', noDoc: 'وثيقة تنتهي اليوم' },
        in: {
          withDoc: { one: '{{doc}} تنتهي خلال يوم', two: '{{doc}} تنتهي خلال يومين', few: '{{doc}} تنتهي خلال {{count}} أيام', many: '{{doc}} تنتهي خلال {{count}} يومًا', other: '{{doc}} تنتهي خلال {{count}} يوم' },
          noDoc: { one: 'تنتهي خلال يوم', two: 'تنتهي خلال يومين', few: 'تنتهي خلال {{count}} أيام', many: 'تنتهي خلال {{count}} يومًا', other: 'تنتهي خلال {{count}} يوم' },
        },
      } },
    } } } });
    t.use('ar');
    const r = (extra: Partial<RideDriverListItem>) => ({ ...emptyRow(), ...extra });
    expect(component.docsBadge(r({}))).toBeNull();
    expect(component.docsBadge(r({ documentsStatus: 'valid' }))).toEqual({ tone: 'is-ok', text: 'سارية' });
    expect(component.docsBadge(r({ documentsStatus: 'expiring', nearestExpiryDocType: 'driving_license', nearestExpiresInDays: 12 })))
      .toEqual({ tone: 'is-warn', text: 'رخصة القيادة تنتهي خلال 12 يومًا' });
    expect(component.docsBadge(r({ documentsStatus: 'expiring', nearestExpiresInDays: 2 }))?.text).toBe('تنتهي خلال يومين');
    expect(component.docsBadge(r({ documentsStatus: 'expiring', nearestExpiresInDays: 0, nearestExpiryDocType: 'driving_license' }))?.text)
      .toBe('رخصة القيادة تنتهي اليوم');
    expect(component.docsBadge(r({ documentsStatus: 'expired', nearestExpiryDocType: 'driving_license' })))
      .toEqual({ tone: 'is-bad', text: 'رخصة القيادة منتهية' });
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: the list\'s availability comes first; drivers/live only tells a trip from busy', fakeAsync(() => {
    setup({}, undefined, 'captains');
    tick(WAIT);
    const r = (extra: Partial<RideDriverListItem>) => ({ ...emptyRow(), ...extra });
    // d-1005 is online in drivers/live, but the list says offline: the list wins.
    expect(component.liveOf(r({ driverId: 'd-1005', availability: 'offline' }))).toBe('offline');
    expect(component.liveOf(r({ driverId: 'd-1006', availability: 'busy' }))).toBe('trip'); // trip id in drivers/live
    expect(component.liveOf(r({ driverId: 'd-1011', availability: 'busy' }))).toBe('busy');
    expect(component.liveOf(r({ driverId: 'd-9999', availability: 'online' }))).toBe('online');
    // Without the list's availability: drivers/live decides as before.
    expect(component.liveOf(r({ driverId: 'd-9999' }))).toBe('offline');
    // Not approved: nothing.
    expect(component.liveOf(r({ driverId: 'd-1005', statusKey: 'suspended', availability: 'online' }))).toBeNull();
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: shows the connection from the list even when drivers/live fails', fakeAsync(() => {
    liveApi.live.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 })));
    setup({}, (a) => {
      const real = a.list.bind(a);
      spyOn(a, 'list').and.callFake((q) => real(q).pipe(map((p) => ({
        ...p, items: p.items.map((x) => ({ ...x, availability: 'online' as const })),
      }))));
    }, 'captains');
    tick(WAIT);
    fixture.detectChanges();
    expect(component.live()).toBeNull();
    expect(rows()[0].querySelector('.rdl-live')?.getAttribute('data-live')).toBe('online');
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: zone names come from the zones API, and its failure falls back to drivers/live', fakeAsync(() => {
    const zones = { listZones: jasmine.createSpy('listZones').and.returnValue(of([
      { code: 'riyadh', nameAr: 'منطقة الرياض', nameEn: 'Riyadh', isActive: true },
      { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah', isActive: false },
    ])) };
    setup({}, undefined, 'captains', undefined, [{ provide: RideZonesApi, useValue: zones }]);
    tick(WAIT);
    fixture.detectChanges();
    expect(zones.listZones).toHaveBeenCalledTimes(1);
    expect(component.zoneName('riyadh')).toBe('منطقة الرياض');
    expect(component.zoneOptions().map((z) => z.code)).toEqual(jasmine.arrayWithExactContents(['riyadh', 'jeddah']));
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: zone names follow a language switch without a reload', fakeAsync(() => {
    setup({}, undefined, 'captains');
    tick(WAIT);
    fixture.detectChanges();
    const t = TestBed.inject(TranslateService);
    t.use('ar');
    expect(component.zoneName('riyadh')).toBe('الرياض');
    t.use('en');
    fixture.detectChanges();
    expect(component.zoneName('riyadh')).toBe('Riyadh');
    expect(component.zoneOptions()[0].name).toBe('Riyadh');
    flush();
    discardPeriodicTasks();
  }));

  it('TAS-3849: a refused zones API leaves the live names', fakeAsync(() => {
    const zones = { listZones: jasmine.createSpy('listZones').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))) };
    setup({}, undefined, 'captains', undefined, [{ provide: RideZonesApi, useValue: zones }]);
    tick(WAIT);
    fixture.detectChanges();
    expect(component.zoneName('riyadh')).toBe('الرياض');
    expect(rows().length).toBe(4);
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
