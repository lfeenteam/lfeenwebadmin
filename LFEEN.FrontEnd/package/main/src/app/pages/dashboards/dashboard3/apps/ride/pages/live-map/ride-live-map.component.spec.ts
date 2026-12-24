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
import { groupIconSvg, groupPins, pinIcon } from './ride-live-map-canvas.component';
import { RideLiveMapComponent, agoKey, readLiveState } from './ride-live-map.component';

const WAIT = 300;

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
    const two = groupIconSvg(pins.slice(0, 2));
    expect(two.svg).toContain('>2<');
    const many = groupIconSvg(Array.from({ length: 120 }, (_, i) => pin(`p${i}`, 24.7, 46.6)));
    expect(many.size).toBeGreaterThan(two.size);
  });
});

describe('pinIcon (TAS-3542)', () => {
  it('draws only the car without names, a label with the name otherwise', () => {
    const car = pinIcon({ name: 'أحمد', tone: 'online', heading: 90 }, false, false);
    expect(car.svg).not.toContain('أحمد');
    expect(car.anchorX).toBe(23);
    // The car is drawn from above (windscreen) and turned to its heading.
    expect(car.svg).toContain('rotate(90)');
    expect(car.svg).toContain('#1F2328');
    const tagged = pinIcon({ name: 'A <b>', tone: 'busy', heading: null }, true, false);
    expect(tagged.svg).toContain('A &lt;b&gt;');
    expect(tagged.height).toBeGreaterThan(car.height);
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
    expect(cmp().items().every((d) => d.availability === 'busy')).toBeTrue();
    el().querySelectorAll<HTMLButtonElement>('.rl-card')[2].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: null } }));
    discardPeriodicTasks();
  }));

  it('the map legend chips show their counts and filter like the cards', fakeAsync(() => {
    setup();
    const chips = el().querySelectorAll<HTMLButtonElement>('.rl-legend .rl-chip');
    expect(Array.from(chips).map((c) => c.querySelector('.rl-chip-n')?.textContent?.trim())).toEqual(['6', '4', '2']);
    chips[0].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: 'online' } }));
    params.next({ status: 'online' });
    tick(WAIT);
    fixture.detectChanges();
    expect(el().querySelectorAll('.rl-legend .rl-chip')[0].getAttribute('aria-pressed')).toBe('true');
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

  it('without a chosen captain, the panel lists the busiest zones first and a zone filters', fakeAsync(() => {
    setup();
    const zones = el().querySelectorAll<HTMLButtonElement>('.rl-zone');
    expect(zones.length).toBe(3);
    expect(zones[0].textContent).toContain('الرياض'); // 7 captains, then Jeddah 2, Dammam 0
    expect(el().querySelector('.rl-more')).toBeNull(); // 3 zones: no "Show all"
    zones[0].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { zone: 'riyadh' } }));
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

  it('asks the relay for each table page (10 rows), while the map keeps its 200', fakeAsync(() => {
    setup((a) => {
      const real = a.live.bind(a);
      // Pretend there are 25 captains: 3 pages of 10 for the table.
      spyOn(a, 'live').and.callFake((q) => (q.pageSize === 10
        ? real({ ...q, pageNumber: 1 }).pipe(map((p) => ({ ...p, pageNumber: q.pageNumber, totalCount: 25, totalPages: 3 })))
        : real(q)));
    });
    const live = api.live as jasmine.Spy;
    expect(live).toHaveBeenCalledWith(jasmine.objectContaining({ pageNumber: 1, pageSize: 200 }));
    expect(live).toHaveBeenCalledWith(jasmine.objectContaining({ pageNumber: 1, pageSize: 10 }));
    expect(el().querySelector('.rl-pager')?.textContent).toContain('1 / 3');
    live.calls.reset();
    cmp().goListPage(2);
    tick(WAIT);
    fixture.detectChanges();
    // Only the table asks again, for page 2.
    expect(live).toHaveBeenCalledTimes(1);
    expect(live).toHaveBeenCalledWith(jasmine.objectContaining({ pageNumber: 2, pageSize: 10 }));
    expect(el().querySelector('.rl-pager')?.textContent).toContain('2 / 3');
    expect(el().querySelector('.rl-table-foot')?.textContent).toContain('d3.ride.liveMap.list.range');
    discardPeriodicTasks();
  }));

  it('a table row past the map\'s 200 still gets its car on the map when chosen', fakeAsync(() => {
    setup();
    const far = { ...cmp().items()[0], driverId: 'far-away', latitude: 26.4, longitude: 50.1 };
    cmp().table.set({ ...cmp().table()!, items: [far] });
    expect(cmp().pins().some((p) => p.id === 'far-away')).toBeFalse();
    cmp().showOnMap('far-away');
    expect(cmp().pins().some((p) => p.id === 'far-away')).toBeTrue();
    discardPeriodicTasks();
  }));

  it('searches by name or plate after a pause, and the map follows', fakeAsync(() => {
    setup();
    const live = spyOn(api, 'live').and.callThrough();
    cmp().onSearch('خالد');
    tick(200);
    expect(live).not.toHaveBeenCalled();
    tick(200);
    expect(live).toHaveBeenCalledWith(jasmine.objectContaining({ search: 'خالد' }));
    tick(WAIT);
    fixture.detectChanges();
    expect(cmp().items().map((d) => d.driverId)).toEqual(['d1']);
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
    expect(spy).toHaveBeenCalledTimes(2); // the map's answer and the table's page
    expect(cmp().status()).toBe('ready');
    expect(cmp().stale()).toBeTrue();
    expect(el().querySelector('.rl-card')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('shows "Ride unavailable" when the service is off, and asks nothing else', fakeAsync(() => {
    setup((a) => {
      spyOn(a, 'status').and.returnValue(of({ enabled: false }));
      spyOn(a, 'live').and.callThrough();
    });
    expect(cmp().status()).toBe('unavailable');
    expect(api.live).not.toHaveBeenCalled();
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
