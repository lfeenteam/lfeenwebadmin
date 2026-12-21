import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError } from 'rxjs';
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
  const rows = () => Array.from(el().querySelectorAll('.rdl-table tbody tr.rdl-row'));

  function setup(params: Record<string, string> = {}, prepare?: (api: RideDriversLocalService) => void, view: 'approvals' | 'captains' = 'approvals') {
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
    fixture = TestBed.createComponent(RideDriversComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(WAIT); // status
    fixture.detectChanges();
    tick(WAIT); // list + counts
    fixture.detectChanges();
  }

  it('opens on the requests waiting for review, with a count on every card', fakeAsync(() => {
    setup();
    expect(component.state()).toEqual({ view: 'approvals', filter: 'pending_review', q: '', page: 1 });
    expect(rows().length).toBe(3);
    expect(el().querySelectorAll('.rdl-card').length).toBe(4);
    expect(component.count('pending_review')).toBe('3');
    expect(component.count('rejected')).toBe('1');
    expect(component.count('renewal_pending')).toBe('2');
    expect(el().querySelector('.rdl-card[aria-selected="true"]')?.getAttribute('data-filter')).toBe('pending_review');
    flush();
  }));

  it('filters with a card and keeps the filter in the URL', fakeAsync(() => {
    setup();
    (el().querySelector('[data-filter="rejected"]') as HTMLElement).click();
    tick(WAIT);
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: jasmine.objectContaining({ status: 'rejected' }), replaceUrl: true }));
    expect(component.state().filter).toBe('rejected');
    expect(rows().length).toBe(1);
    flush();
  }));

  it('opens the captains page (its own sidebar item) on approved, and counts its statuses', fakeAsync(() => {
    setup({}, undefined, 'captains');
    expect(component.state()).toEqual(jasmine.objectContaining({ view: 'captains', filter: 'approved' }));
    expect(el().querySelectorAll('.rdl-card').length).toBe(4);
    expect(rows().length).toBe(2);
    expect(component.count('closed')).toBe('1');
    expect(component.count('all')).toBe('9');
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
