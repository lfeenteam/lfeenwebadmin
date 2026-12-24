import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Params, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, throwError } from 'rxjs';
import { RideTripsApi, RideTripsListMemory, RideTripsLocalService } from '../../services/ride-trips.service';
import { RideTripsComponent, queryOf, rangeProblem, readTripsState } from './ride-trips.component';

/** The local source answers after 300 ms. */
const WAIT = 350;

describe('RideTripsComponent (TAS-3596)', () => {
  let fixture: ComponentFixture<RideTripsComponent>;
  let component: RideTripsComponent;
  let api: RideTripsLocalService;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let navigate: jasmine.Spy;

  const el = (): HTMLElement => fixture.nativeElement;
  const settle = () => {
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  };

  function setup(params: Params = {}, tweak?: (a: RideTripsLocalService) => void) {
    api = new RideTripsLocalService();
    tweak?.(api);
    query = new BehaviorSubject(convertToParamMap(params));
    navigate = jasmine.createSpy('navigate').and.callFake((commands: unknown[], extras: any) => {
      if (Array.isArray(commands) && commands.length === 0) {
        const next = Object.fromEntries(Object.entries(extras?.queryParams ?? {}).filter(([, v]) => v !== null && v !== undefined));
        query.next(convertToParamMap(next));
      }
      return Promise.resolve(true);
    });
    TestBed.configureTestingModule({
      imports: [RideTripsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideTripsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: query, snapshot: { queryParamMap: convertToParamMap(params) } } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(RideTripsComponent);
    component = fixture.componentInstance;
    settle();
  }

  it('shows running trips on top and the newest trips in the table', fakeAsync(() => {
    setup();
    expect(component.status()).toBe('ready');
    expect(component.live()?.total).toBe(6);
    expect(el().querySelectorAll('.rt-tile').length).toBe(6);
    expect(el().querySelectorAll('.rt-row').length).toBeGreaterThan(0);
    // The default period is the last 7 days.
    expect(component.state().range).toBe('7d');
    discardPeriodicTasks();
  }));

  it('tabs, a live tile and the status menu filter through the URL', fakeAsync(() => {
    setup();
    component.setGroup('live');
    settle();
    expect(navigate.calls.mostRecent().args[1].queryParams.status).toBe('live');
    expect(component.rows().every((r) => r.isLive)).toBeTrue();

    component.pickLive('arriving');
    settle();
    expect(component.state().status).toBe('arriving');
    expect(component.group()).toBe('live');
    expect(component.rows().every((r) => r.statusKey === 'arriving')).toBeTrue();

    // The same tile again goes back to every running trip.
    component.pickLive('arriving');
    settle();
    expect(component.state().status).toBe('live');

    component.setStatus('completed');
    settle();
    expect(component.group()).toBe('ended');
    discardPeriodicTasks();
  }));

  it('debounces the search and opens a trip on its own page', fakeAsync(() => {
    setup();
    component.onSearch('سارة');
    tick(100);
    expect(component.state().q).toBe('');
    tick(300);
    settle();
    expect(component.state().q).toBe('سارة');
    expect(component.rows().every((r) => r.rider?.name === 'سارة العتيبي')).toBeTrue();

    component.open(component.rows()[0]);
    expect(navigate).toHaveBeenCalledWith([component.rows()[0].tripId], jasmine.objectContaining({ relativeTo: jasmine.anything() }));
    discardPeriodicTasks();
  }));

  it('shows a filter error from the relay without blocking the page', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'list').and.returnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'ADMIN_TRIPS_FILTER_INVALID' } }))));
    expect(component.status()).toBe('ready');
    expect(component.filterError()).toBe('d3.ride.trips.errors.filterInvalid');
    discardPeriodicTasks();
  }));

  it('shows the no-permission and unavailable states', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'list').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(component.status()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('goes straight to the trip from the old ?tripId= link (global search)', fakeAsync(() => {
    setup({ tripId: 'abc' });
    expect(navigate).toHaveBeenCalledWith(['abc'], jasmine.objectContaining({ replaceUrl: true }));
    discardPeriodicTasks();
  }));

  it('shows a category by its name from the categories list, not a fixed translation', fakeAsync(() => {
    setup();
    tick(400);
    fixture.detectChanges();
    expect(component.categoryName('comfort')).toBe('كومفورت');
    // A category the list doesn't know (added later, list not readable) falls back to its key.
    expect(component.categoryName('new_kind')).toBe('new_kind');
    discardPeriodicTasks();
  }));

  it('redoes worked-out texts when the language changes, with no reload', fakeAsync(() => {
    setup();
    const translate = TestBed.inject(TranslateService);
    translate.use('ar');
    tick();
    const arabic = component.rangeText();
    translate.use('en');
    tick();
    const english = component.rangeText();
    expect(english).not.toBe(arabic);
    expect(english).toMatch(/Dec/);
    discardPeriodicTasks();
  }));

  it('remembers the list filters for "Back to trips"', fakeAsync(() => {
    setup({ status: 'ended', q: 'خالد' });
    expect(TestBed.inject(RideTripsListMemory).params()).toEqual(jasmine.objectContaining({ status: 'ended', q: 'خالد' }));
    discardPeriodicTasks();
  }));
});

describe('Trips list state (TAS-3596)', () => {
  it('reads the URL, dropping anything unknown', () => {
    const s = readTripsState(convertToParamMap({ status: 'weird', range: 'custom', from: '2026-12-22', to: '2026-12-01', size: '7', page: '-3' }));
    expect(s).toEqual({ status: 'all', range: '7d', from: '', to: '', q: '', page: 1, size: 20 });
    const ok = readTripsState(convertToParamMap({ status: 'no_show', range: 'custom', from: '2026-12-01', to: '2026-12-22', size: '50', page: '3', q: ' ABC ' }));
    expect(ok).toEqual({ status: 'no_show', range: 'custom', from: '2026-12-01', to: '2026-12-22', q: 'ABC', page: 3, size: 50 });
  });

  it('turns the period into Riyadh days for the relay', () => {
    const base = readTripsState(convertToParamMap({}));
    expect(queryOf({ ...base, range: 'today' }, '2026-12-22')).toEqual(jasmine.objectContaining({ from: '2026-12-22', to: '2026-12-22' }));
    expect(queryOf({ ...base, range: '7d' }, '2026-12-22')).toEqual(jasmine.objectContaining({ from: '2026-12-16', to: '2026-12-22' }));
    expect(queryOf({ ...base, range: '30d' }, '2026-12-22')).toEqual(jasmine.objectContaining({ from: '2026-11-23' }));
    expect(queryOf({ ...base, range: 'all' }, '2026-12-22')).toEqual(jasmine.objectContaining({ from: '', to: '' }));
  });

  it('checks a custom range like the relay', () => {
    expect(rangeProblem('2026-12-01', '2026-12-22')).toBe('');
    expect(rangeProblem('2026-12-22', '2026-12-01')).toBe('order');
    expect(rangeProblem('2025-01-01', '2026-12-22')).toBe('tooLong');
    expect(rangeProblem('', '2026-12-22')).toBe('invalid');
  });
});
