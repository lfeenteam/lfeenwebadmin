import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { map } from 'rxjs/operators';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RideLiveDriversApi, RideLiveDriversLocalService } from '../../services/ride-live-drivers.service';
import { RideTripsApi, RideTripsLocalService } from '../../services/ride-trips.service';
import { carMarkerHtml, groupMarkerHtml, groupPins, viewBounds } from './ride-live-map-canvas.component';
import { RideLiveMapComponent, agoKey, isMissingEndpoint, plateParts, readLiveState, sameBounds } from './ride-live-map.component';

const WAIT = 300;
/** Past the map's pause after it stops moving. */
const VIEW_WAIT = 400;
/** Past the search pause and the answer. */
const SEARCH_AND_ANSWER = 400 + WAIT;
/** Around Jeddah (the samples' d8 and d9). */
const JEDDAH = { north: 21.7, south: 21.4, east: 39.3, west: 39.0 };
/** An empty part of the desert. */
const EMPTY = { north: 20.1, south: 20.0, east: 45.1, west: 45.0 };

describe('live map helpers (TAS-3861)', () => {
  it('reads the map view as north / south / east / west, none across the 180° line', () => {
    const ll = (lat: number, lng: number) => ({ lat: () => lat, lng: () => lng });
    expect(viewBounds({ getNorthEast: () => ll(24.9, 46.9), getSouthWest: () => ll(24.5, 46.5) }))
      .toEqual({ north: 24.9, south: 24.5, east: 46.9, west: 46.5 });
    expect(viewBounds({ getNorthEast: () => ll(10, -170), getSouthWest: () => ll(0, 170) })).toBeNull();
    expect(viewBounds(undefined)).toBeNull();
  });

  it('treats views ~10 m apart as the same', () => {
    expect(sameBounds(JEDDAH, { ...JEDDAH, north: 21.70001 })).toBeTrue();
    expect(sameBounds(JEDDAH, { ...JEDDAH, north: 21.75 })).toBeFalse();
    expect(sameBounds(null, null)).toBeTrue();
    expect(sameBounds(null, JEDDAH)).toBeFalse();
  });

  it('knows a missing endpoint (404 / 405) from Ride being off', () => {
    expect(isMissingEndpoint(new HttpErrorResponse({ status: 404 }))).toBeTrue();
    expect(isMissingEndpoint(new HttpErrorResponse({ status: 405 }))).toBeTrue();
    expect(isMissingEndpoint(new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } }))).toBeFalse();
    expect(isMissingEndpoint(new HttpErrorResponse({ status: 500 }))).toBeFalse();
  });
});

describe('readLiveState (TAS-3542)', () => {
  it('opens every captain for missing or unknown values', () => {
    expect(readLiveState({})).toEqual({ status: 'all', zone: null });
    expect(readLiveState({ status: 'weird', zone: '<x>' })).toEqual({ status: 'all', zone: null });
    expect(readLiveState({ status: 'stale', zone: 'riyadh' })).toEqual({ status: 'stale', zone: 'riyadh' });
  });

  it('says seconds under a minute, minutes after', () => {
    expect(agoKey(4)).toEqual({ key: 'seconds', n: 4 });
    expect(agoKey(125)).toEqual({ key: 'minutes', n: 2 });
  });
});

describe('groupPins (TAS-3542)', () => {
  const pin = (id: string, lat: number, lng: number, tone: 'online' | 'busy' | 'stale' = 'online') => ({ id, lat, lng, name: id, tone, heading: null });
  // Two captains ~1 km apart in Riyadh, one in Jeddah.
  const pins = [pin('a', 24.7136, 46.6753), pin('b', 24.7200, 46.6800, 'busy'), pin('c', 21.5433, 39.1728)];

  it('groups nearby captains when zoomed out, and separates them when zoomed in', () => {
    const far = groupPins(pins, 6, null, 110);
    expect(far.length).toBe(2);
    expect(far.find((g) => g.members.length === 2)!.members.map((p) => p.id)).toEqual(['a', 'b']);
    const near = groupPins(pins, 16, null, 110);
    expect(near.every((g) => g.members.length === 1)).toBeTrue();
  });

  it('never hides the chosen captain inside a group', () => {
    const groups = groupPins(pins, 6, 'b', 110);
    expect(groups.some((g) => g.members.length === 1 && g.members[0].id === 'b')).toBeTrue();
    expect(groups.some((g) => g.members.length === 1 && g.members[0].id === 'a')).toBeTrue();
  });

  it('draws a group with its count, bigger for bigger groups', () => {
    const two = groupMarkerHtml(pins.slice(0, 2));
    expect(two.html).toContain('>2<');
    expect(two.html).toContain('is-online'); // one online, one busy: online wins the tie
    const many = groupMarkerHtml(Array.from({ length: 120 }, (_, i) => pin(`p${i}`, 24.7, 46.6)));
    expect(many.size).toBeGreaterThan(two.size);
  });
});

describe('carMarkerHtml (TAS-3542)', () => {
  it('draws only the car without names, a label with the name otherwise', () => {
    const car = carMarkerHtml({ name: 'أحمد', tone: 'online' }, false, false, 90);
    expect(car).not.toContain('أحمد');
    // The car is drawn from above (windscreen), turned to its heading, in its status colour.
    expect(car).toContain('rotate(90deg)');
    expect(car).toContain('#1B1D21');
    expect(car).toContain('is-online');
    const chosen = carMarkerHtml({ name: 'A <b>', tone: 'busy' }, true, false, 0);
    expect(chosen).toContain('A &lt;b&gt;');
    expect(chosen).toContain('is-selected');
    expect(chosen).toContain('rlc-label');
  });
});

describe('plateParts', () => {
  it('splits a Saudi plate into its printed parts, Latin letters under the Arabic ones', () => {
    expect(plateParts('ا ب ح 1234')).toEqual({ arLetters: 'ا ب ح', latinLetters: 'J B A', digits: '1 2 3 4', arDigits: '١ ٢ ٣ ٤' });
    expect(plateParts('7 د ر')?.digits).toBe('7');
  });

  it('leaves anything that is not a plate of that shape to be shown as text', () => {
    expect(plateParts(null)).toBeNull();
    expect(plateParts('ت ر ك 6634')).toBeNull(); // ت is not a plate letter
    expect(plateParts('ABC 1234')).toBeNull();
    expect(plateParts('ا ب 12345')).toBeNull();
  });
});

describe('RideLiveMapComponent: the live operations map (TAS-3542)', () => {
  let fixture: ComponentFixture<RideLiveMapComponent>;
  let api: RideLiveDriversLocalService;
  let params: BehaviorSubject<Record<string, string>>;
  let navigate: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement;
  const cmp = () => fixture.componentInstance;

  function setup(customize?: (a: RideLiveDriversLocalService) => void) {
    api = new RideLiveDriversLocalService();
    customize?.(api);
    params = new BehaviorSubject({});
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    TestBed.configureTestingModule({
      imports: [RideLiveMapComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideLiveDriversApi, useValue: api },
        { provide: RideTripsApi, useValue: new RideTripsLocalService() },
        { provide: ActivatedRoute, useValue: { queryParams: params } },
        { provide: Router, useValue: { navigate } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        // No Google Maps in tests: the map shows its message, the page still works.
        { provide: GoogleMapsLoaderService, useValue: { load: () => Promise.reject(new Error('no maps')) } },
      ],
    });
    fixture = TestBed.createComponent(RideLiveMapComponent);
    fixture.detectChanges();
    tick(WAIT); // status
    tick(WAIT); // live
    fixture.detectChanges();
  }

  it('shows the four counts from the summary', fakeAsync(() => {
    setup();
    const values = Array.from(el().querySelectorAll('.rl-card-value')).map((v) => v.textContent?.trim());
    expect(values).toEqual(['10', '6', '4', '2']);
    discardPeriodicTasks();
  }));

  it('a card filters by its status through the URL, and pressing it again shows everyone', fakeAsync(() => {
    setup();
    el().querySelectorAll<HTMLButtonElement>('.rl-card')[2].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: 'busy' } }));
    params.next({ status: 'busy' });
    tick(WAIT);
    fixture.detectChanges();
    expect(cmp().rows().every((d) => d.availability === 'busy')).toBeTrue();
    expect(cmp().points().every((p) => p.availability === 'busy')).toBeTrue();
    el().querySelectorAll<HTMLButtonElement>('.rl-card')[2].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: null } }));
    discardPeriodicTasks();
  }));

  it('nothing floats on the map but its notes: the cards are the legend', fakeAsync(() => {
    setup();
    expect(el().querySelector('.rl-map .rl-legend')).toBeNull();
    params.next({ status: 'online' });
    tick(WAIT);
    fixture.detectChanges();
    expect(el().querySelectorAll('.rl-card')[1].getAttribute('aria-pressed')).toBe('true');
    discardPeriodicTasks();
  }));

  it('draws the online trend from the answers since the page opened (three at least)', fakeAsync(() => {
    setup();
    expect(el().querySelector('.rl-trend')).toBeNull(); // one answer so far
    tick(15_000);
    tick(WAIT);
    tick(15_000);
    tick(WAIT);
    fixture.detectChanges();
    expect(cmp().history().length).toBe(3);
    expect(el().querySelector('.rl-trend .rl-spark-line')).not.toBeNull();
    expect(el().querySelector('.rl-trend-text')?.textContent).toContain('d3.ride.liveMap.cards.trendFlat');
    discardPeriodicTasks();
  }));

  it('the side column has a captains tab and a zones tab; both stay on the page', fakeAsync(() => {
    setup();
    const tabs = el().querySelectorAll<HTMLButtonElement>('.rl-tabs .rl-tab');
    expect(tabs.length).toBe(2);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    tabs[1].click();
    fixture.detectChanges();
    expect(cmp().sideTab()).toBe('zones');
    expect(el().querySelectorAll('.rl-tab-body')[0].hasAttribute('hidden')).toBeTrue();
    expect(el().querySelectorAll('.rl-tab-body')[1].hasAttribute('hidden')).toBeFalse();
    discardPeriodicTasks();
  }));

  it('says so on the map when the filtered captains have no location at all', fakeAsync(() => {
    setup();
    expect(el().querySelector('.rl-empty.is-wide')).toBeNull();
    params.next({ zone: 'none' }); // only Sultan (d10), who never sent a location
    tick(WAIT);
    fixture.detectChanges();
    expect(el().querySelector('.rl-empty.is-wide')?.textContent).toContain('d3.ride.liveMap.empty.noPins.title');
    expect(el().querySelectorAll('.rl-table tbody tr').length).toBe(1);
    discardPeriodicTasks();
  }));

  it('without a chosen captain, the panel lists the zones from drivers/live/zones, busiest first, and a zone filters', fakeAsync(() => {
    setup((a) => spyOn(a, 'zones').and.callThrough());
    expect(api.zones).toHaveBeenCalledWith({ pageNumber: 1, pageSize: 5, search: '' });
    const zones = el().querySelectorAll<HTMLButtonElement>('.rl-zone');
    expect(zones.length).toBe(3);
    expect(zones[0].textContent).toContain('الرياض'); // 7 captains, then Jeddah 2, Dammam 0
    expect(el().querySelector('.rl-zones-foot')).toBeNull(); // 3 zones: one page
    zones[0].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { zone: 'riyadh' } }));
    discardPeriodicTasks();
  }));

  it('pages and searches the zones through the relay', fakeAsync(() => {
    setup((a) => {
      const real = a.zones.bind(a);
      // One zone per page, so there are 3 pages.
      spyOn(a, 'zones').and.callFake((q) => real({ ...q, pageSize: 1 }));
    });
    const zones = api.zones as jasmine.Spy;
    expect(el().querySelector('.rl-zones-foot .rl-pager')?.textContent).toContain('1 / 3');
    zones.calls.reset();
    el().querySelectorAll<HTMLButtonElement>('.rl-zones-foot .rd-icon-btn')[1].click();
    tick(WAIT);
    fixture.detectChanges();
    expect(zones).toHaveBeenCalledOnceWith(jasmine.objectContaining({ pageNumber: 2 }));
    expect(el().querySelector('.rl-zone')?.textContent).toContain('جدة');
    zones.calls.reset();
    cmp().onZoneSearch('الدمام');
    tick(200);
    expect(zones).not.toHaveBeenCalled();
    tick(200);
    expect(zones).toHaveBeenCalledOnceWith(jasmine.objectContaining({ pageNumber: 1, search: 'الدمام' }));
    tick(WAIT);
    fixture.detectChanges();
    expect(Array.from(el().querySelectorAll('.rl-zone')).map((z) => z.textContent)).toEqual([jasmine.stringContaining('الدمام')]);
    cmp().onZoneSearch('mars');
    tick(SEARCH_AND_ANSWER);
    fixture.detectChanges();
    expect(el().querySelector('.rl-zones .rd-muted')?.textContent).toContain('d3.ride.liveMap.zones.noMatch');
    discardPeriodicTasks();
  }));

  it('without drivers/live/zones (404), pages the summary\'s zones here as before', fakeAsync(() => {
    setup((a) => spyOn(a, 'zones').and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 }))));
    expect(cmp().status()).toBe('ready');
    expect(el().querySelectorAll('.rl-zone').length).toBe(3);
    expect(el().querySelector('.rl-zone')?.textContent).toContain('الرياض');
    discardPeriodicTasks();
  }));

  it('the table lists the filtered captains, those without a location too, and a row chooses one', fakeAsync(() => {
    setup();
    params.next({ status: 'online' });
    tick(WAIT);
    fixture.detectChanges();
    const rows = el().querySelectorAll<HTMLTableRowElement>('.rl-table tbody tr');
    expect(rows.length).toBe(6);
    // Sultan (d10) has no location: listed, labelled, last.
    expect(rows[5].textContent).toContain('d3.ride.liveMap.list.noLocation');
    rows[5].querySelector<HTMLButtonElement>('.rl-row-btn')!.click();
    fixture.detectChanges();
    expect(cmp().selectedId()).toBe('d10');
    expect(rows[5].classList).toContain('is-on');
    expect(el().querySelector('.rl-warn')?.textContent).toContain('d3.ride.liveMap.panel.noLocationText');
    discardPeriodicTasks();
  }));

  it('pages the table 10 rows at a time, the panel and the page never scroll inside', fakeAsync(() => {
    setup();
    expect(el().querySelectorAll('.rl-table tbody tr').length).toBe(10);
    expect(el().querySelector('.rl-pager')).toBeNull(); // 10 captains: one page
    // A busy captain's trip is a button that opens the trip.
    const trip = el().querySelector<HTMLButtonElement>('.rl-table .rl-trip-link')!;
    expect(trip.getAttribute('aria-label')).toContain('d3.ride.liveMap.panel.openTripRef');
    trip.click();
    expect(navigate).toHaveBeenCalledWith(['../trips', jasmine.any(String)], jasmine.anything());
    discardPeriodicTasks();
  }));

  it('asks drivers/live once for the counts with the table page (10 rows), and the map from drivers/live/map', fakeAsync(() => {
    setup((a) => {
      const real = a.live.bind(a);
      // Pretend there are 25 captains: 3 pages of 10 for the table.
      spyOn(a, 'live').and.callFake((q) => real({ ...q, pageNumber: 1 })
        .pipe(map((p) => ({ ...p, pageNumber: q.pageNumber, totalCount: 25, totalPages: 3 }))));
      spyOn(a, 'map').and.callThrough();
    });
    const live = api.live as jasmine.Spy;
    // No more 200-captain request: one drivers/live of 10, and the map's own request for the whole filter.
    expect(live).toHaveBeenCalledOnceWith(jasmine.objectContaining({ pageNumber: 1, pageSize: 10 }));
    expect(api.map).toHaveBeenCalledOnceWith({ status: 'all', zone: null, search: '', bounds: null });
    expect(cmp().pins().length).toBe(9); // every sample with a location (d10 has none)
    expect(el().querySelector('.rl-pager')?.textContent).toContain('1 / 3');
    live.calls.reset();
    cmp().goListPage(2);
    tick(WAIT);
    fixture.detectChanges();
    // Only the table asks again, for page 2.
    expect(live).toHaveBeenCalledOnceWith(jasmine.objectContaining({ pageNumber: 2, pageSize: 10 }));
    expect(el().querySelector('.rl-pager')?.textContent).toContain('2 / 3');
    expect(el().querySelector('.rl-table-foot')?.textContent).toContain('d3.ride.liveMap.list.range');
    discardPeriodicTasks();
  }));

  it('once framed, asks for the part on screen after the map stops: one request for the last stop', fakeAsync(() => {
    setup((a) => spyOn(a, 'map').and.callThrough());
    const mapSpy = api.map as jasmine.Spy;
    mapSpy.calls.reset();
    cmp().onView(EMPTY);
    tick(100);
    cmp().onView(JEDDAH); // still moving: only this stop counts
    tick(VIEW_WAIT);
    expect(mapSpy).toHaveBeenCalledOnceWith({ status: 'all', zone: null, search: '', bounds: JEDDAH });
    tick(WAIT);
    fixture.detectChanges();
    expect(cmp().bounded()).toBeTrue();
    expect(cmp().points().map((p) => p.driverId).sort()).toEqual(['d8', 'd9']);
    // The map settles again on the same place: nothing new is asked.
    mapSpy.calls.reset();
    cmp().onView({ ...JEDDAH, north: JEDDAH.north + 0.00001 });
    tick(VIEW_WAIT);
    expect(mapSpy).not.toHaveBeenCalled();
    // The 15 s refresh keeps the part on screen.
    tick(15_000);
    expect(mapSpy).toHaveBeenCalledWith(jasmine.objectContaining({ bounds: JEDDAH }));
    discardPeriodicTasks();
  }));

  it('a new filter asks the map for the whole filter again (so it frames it), not the old part', fakeAsync(() => {
    setup((a) => spyOn(a, 'map').and.callThrough());
    cmp().onView(JEDDAH);
    tick(VIEW_WAIT + WAIT);
    const mapSpy = api.map as jasmine.Spy;
    mapSpy.calls.reset();
    params.next({ status: 'busy' });
    tick(WAIT);
    expect(mapSpy).toHaveBeenCalledOnceWith({ status: 'busy', zone: null, search: '', bounds: null });
    expect(cmp().pointsKey()).toBe('busy||');
    discardPeriodicTasks();
  }));

  it('says when the part on screen has no captains', fakeAsync(() => {
    setup();
    cmp().onView(EMPTY);
    tick(VIEW_WAIT + WAIT);
    fixture.detectChanges();
    expect(el().querySelector('.rl-empty.is-wide')).toBeNull();
    expect(el().querySelector('.rl-map-note')?.textContent).toContain('d3.ride.liveMap.map.noneHere');
    discardPeriodicTasks();
  }));

  it('shows a note when the map\'s answer is cut (isTruncated)', fakeAsync(() => {
    setup((a) => {
      const real = a.map.bind(a);
      spyOn(a, 'map').and.callFake((q) => real(q).pipe(map((ans) => ({ ...ans, isTruncated: true }))));
    });
    expect(el().querySelector('.rl-map-note')?.textContent).toContain('d3.ride.liveMap.map.truncated');
    discardPeriodicTasks();
  }));

  it('without drivers/live/map (404), the map reads drivers/live\'s 200 as before', fakeAsync(() => {
    setup((a) => {
      spyOn(a, 'map').and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
      spyOn(a, 'live').and.callThrough();
    });
    tick(WAIT);
    fixture.detectChanges();
    expect(api.live).toHaveBeenCalledWith(jasmine.objectContaining({ pageNumber: 1, pageSize: 200 }));
    expect(cmp().pins().length).toBe(9);
    expect(cmp().status()).toBe('ready');
    // The view no longer asks anything (the 200 are the whole filter).
    (api.map as jasmine.Spy).calls.reset();
    cmp().onView(JEDDAH);
    tick(VIEW_WAIT);
    expect(api.map).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('a failed map request keeps the cars shown', fakeAsync(() => {
    setup();
    const before = cmp().pins().length;
    spyOn(api, 'map').and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    tick(15_000);
    tick(WAIT);
    fixture.detectChanges();
    expect(cmp().pins().length).toBe(before);
    discardPeriodicTasks();
  }));

  it('a table row whose car is outside the map\'s answer still gets its car on the map when chosen', fakeAsync(() => {
    setup();
    const far = { ...cmp().rows()[0], driverId: 'far-away', latitude: 26.4, longitude: 50.1 };
    cmp().table.set({ ...cmp().table()!, items: [far] });
    expect(cmp().pins().some((p) => p.id === 'far-away')).toBeFalse();
    cmp().showOnMap('far-away');
    expect(cmp().pins().some((p) => p.id === 'far-away')).toBeTrue();
    discardPeriodicTasks();
  }));

  it('a car chosen on the map that is not on the table page: its full row is read by name, matched by id', fakeAsync(() => {
    setup();
    // The table shows another page: Turki (d8) is only a map point.
    cmp().table.set({ ...cmp().table()!, items: [] });
    const live = spyOn(api, 'live').and.callThrough();
    cmp().select('d8');
    fixture.detectChanges();
    expect(cmp().selectedPartial()).toBeTrue();
    expect(el().querySelector('.rl-panel .rl-rows[aria-busy="true"]')).not.toBeNull();
    expect(live).toHaveBeenCalledWith(jasmine.objectContaining({ status: 'all', zone: null, search: 'تركي الحربي', pageNumber: 1 }));
    tick(WAIT);
    fixture.detectChanges();
    expect(cmp().selectedPartial()).toBeFalse();
    expect(cmp().selected()?.plateNumber).toBe('ت ر ك 6634');
    expect(el().querySelector('.rl-panel')?.textContent).toContain('ت ر ك 6634');
    discardPeriodicTasks();
  }));

  it('says so when a map-chosen captain\'s details can\'t be read, and keeps the profile button', fakeAsync(() => {
    setup();
    cmp().table.set({ ...cmp().table()!, items: [] });
    spyOn(api, 'live').and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    cmp().select('d8');
    fixture.detectChanges();
    expect(el().querySelector('.rl-panel .rl-warn')?.textContent).toContain('d3.ride.liveMap.panel.detailFailed');
    el().querySelector<HTMLButtonElement>('.rl-actions .rd-btn-ghost')!.click();
    expect(navigate).toHaveBeenCalledWith(['../captains', 'd8'], jasmine.anything());
    discardPeriodicTasks();
  }));

  it('searches by name or plate after a pause, and the map follows', fakeAsync(() => {
    setup();
    const live = spyOn(api, 'live').and.callThrough();
    const mapSpy = spyOn(api, 'map').and.callThrough();
    cmp().onSearch('خالد');
    tick(200);
    expect(live).not.toHaveBeenCalled();
    tick(200);
    expect(live).toHaveBeenCalledWith(jasmine.objectContaining({ search: 'خالد' }));
    expect(mapSpy).toHaveBeenCalledWith(jasmine.objectContaining({ search: 'خالد', bounds: null }));
    tick(WAIT);
    fixture.detectChanges();
    expect(cmp().rows().map((d) => d.driverId)).toEqual(['d1']);
    expect(cmp().pins().length).toBe(1);
    discardPeriodicTasks();
  }));

  it('choosing a busy captain shows the trip and opens it', fakeAsync(() => {
    setup();
    cmp().select('d1');
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    expect(el().querySelector('.rl-panel-title')?.textContent).toContain('d3.ride.liveMap.panel.trip');
    // Their trip's drop-off goes to the map for the dashed line, when the trip has one.
    const dropoff = cmp().trip()?.detail?.trip.dropoff;
    expect(cmp().dropoff()).toEqual(dropoff ? { lat: dropoff.latitude, lng: dropoff.longitude } : null);
    const open = el().querySelector<HTMLButtonElement>('.rl-actions .rd-btn:not(.rd-btn-ghost)')!;
    open.click();
    expect(navigate).toHaveBeenCalledWith(['../trips', 't-88231'], jasmine.anything());
    discardPeriodicTasks();
  }));

  it('a stale captain shows the warning and the captain profile button', fakeAsync(() => {
    setup();
    cmp().select('d5');
    fixture.detectChanges();
    expect(el().querySelector('.rl-warn')).not.toBeNull();
    el().querySelector<HTMLButtonElement>('.rl-actions .rd-btn-ghost')!.click();
    expect(navigate).toHaveBeenCalledWith(['../captains', 'd5'], jasmine.anything());
    discardPeriodicTasks();
  }));

  it('refreshes every 15 s and keeps the map when a refresh fails', fakeAsync(() => {
    setup();
    const spy = spyOn(api, 'live').and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    tick(15_000);
    fixture.detectChanges();
    expect(spy).toHaveBeenCalledTimes(1); // the counts with the table's page (the map has its own request)
    expect(cmp().status()).toBe('ready');
    expect(cmp().stale()).toBeTrue();
    expect(el().querySelector('.rl-card')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('shows "Ride unavailable" when the service is off, and asks nothing else', fakeAsync(() => {
    setup((a) => {
      spyOn(a, 'status').and.returnValue(of({ enabled: false }));
      spyOn(a, 'live').and.callThrough();
      spyOn(a, 'map').and.callThrough();
      spyOn(a, 'zones').and.callThrough();
    });
    expect(cmp().status()).toBe('unavailable');
    expect(api.live).not.toHaveBeenCalled();
    expect(api.map).not.toHaveBeenCalled();
    expect(api.zones).not.toHaveBeenCalled();
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('shows "no permission" on 403 without a retry button', fakeAsync(() => {
    setup((a) => spyOn(a, 'status').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(cmp().status()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker .rd-btn')).toBeNull();
    discardPeriodicTasks();
  }));

  it('an invalid filter clears the filters and warns', fakeAsync(() => {
    setup();
    params.next({ zone: 'mars' });
    tick(WAIT);
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: null, zone: null } }));
    discardPeriodicTasks();
  }));
});
