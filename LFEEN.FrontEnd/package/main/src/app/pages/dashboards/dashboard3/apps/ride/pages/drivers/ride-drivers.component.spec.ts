import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { map } from 'rxjs/operators';
import { RideDriversApi, RideDriversLocalService, RideDriversQueue } from '../../services/ride-drivers.service';
import { RideDriversComponent, readState } from './ride-drivers.component';

/** The local source answers after 300 ms. */
const WAIT = 350;

describe('RideDriversComponent (TAS-3518)', () => {
  let fixture: ComponentFixture<RideDriversComponent>;
  let component: RideDriversComponent;
  let api: RideDriversLocalService;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let navigate: jasmine.Spy;

  const el = (): HTMLElement => fixture.nativeElement;
  const rows = () => Array.from(el().querySelectorAll('.rdl-list .rdl-item:not(.is-skeleton)'));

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

  it('shows the no-permission state on 403', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'status').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(component.status()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker button')).toBeNull();
    flush();
    discardPeriodicTasks();
  }));
});
