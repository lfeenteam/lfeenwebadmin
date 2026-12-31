import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../../../services/login/login.service';
import { RideTripsPage } from '../../../interfaces/ride-trips.model';
import { RideTripsApi, RideTripsListMemory, RideTripsLocalService } from '../../../services/ride-trips.service';
import { RideTripDetailComponent } from './ride-trip-detail.component';

const WAIT = 350;

describe('RideTripDetailComponent (TAS-3596)', () => {
  let fixture: ComponentFixture<RideTripDetailComponent>;
  let component: RideTripDetailComponent;
  let api: RideTripsLocalService;
  let toastr: jasmine.SpyObj<ToastrService>;
  let navigate: jasmine.Spy;
  let permissions: WritableSignal<string[]>;

  const el = (): HTMLElement => fixture.nativeElement;
  const settle = () => {
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  };

  /** A sample trip id by its status (the local source's sample trips). */
  function tripWith(status: string): string {
    let page: RideTripsPage | undefined;
    api.list({ status: 'all', from: '', to: '', search: '', pageNumber: 1, pageSize: 100 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find((t) => t.statusKey === status)!.tripId;
  }

  function setup(status: string, opts: { manage?: boolean; id?: string } = {}) {
    api = new RideTripsLocalService();
    const id = opts.id ?? tripWith(status);
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    permissions = signal(opts.manage === false ? ['RideTrips.View'] : ['RideTrips.View', 'RideTrips.Manage']);
    TestBed.configureTestingModule({
      imports: [RideTripDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideTripsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tripId: id })) } },
        { provide: Router, useValue: { navigate } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });
    fixture = TestBed.createComponent(RideTripDetailComponent);
    component = fixture.componentInstance;
    settle();
  }

  it('shows the trip: people, history, offers; the map waits for Google Maps', fakeAsync(() => {
    setup('arriving');
    expect(component.status()).toBe('ready');
    expect(el().querySelectorAll('.rtd-step').length).toBe(component.detail()!.events.length);
    expect(el().querySelectorAll('.rtd-table tbody tr').length).toBe(component.detail()!.offers.length);
    expect(el().querySelector('app-ride-trip-map')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('an address the trip has no text for says so, instead of a dash', fakeAsync(() => {
    setup('arriving');
    const d = component.detail()!;
    component.detail.set({ ...d, trip: { ...d.trip, dropoffAddress: null } });
    fixture.detectChanges();
    const ends = el().querySelectorAll('.rtd-address strong');
    expect(ends[1].textContent).toContain('d3.ride.trips.detail.noAddress');
    expect(ends[1].classList).toContain('is-none');
    expect(ends[0].classList).not.toContain('is-none');
    discardPeriodicTasks();
  }));

  it('pointing at an address card points the map at that end, only when it is on the map', fakeAsync(() => {
    setup('arriving');
    el().querySelectorAll<HTMLElement>('.rtd-address')[0].dispatchEvent(new Event('mouseenter'));
    expect(component.mapFocus()).toBe('pickup');
    el().querySelectorAll<HTMLElement>('.rtd-address')[0].dispatchEvent(new Event('mouseleave'));
    expect(component.mapFocus()).toBeNull();
    const d = component.detail()!;
    component.detail.set({ ...d, trip: { ...d.trip, dropoff: null } });
    fixture.detectChanges();
    component.pointMap('dropoff');
    expect(component.mapFocus()).toBeNull();
    discardPeriodicTasks();
  }));

  it('marks only the history steps that came with a refresh as new', fakeAsync(() => {
    setup('arriving');
    fixture.detectChanges();
    expect(el().querySelector('.rtd-step.is-new')).toBeNull(); // first load: nothing is new
    const d = component.detail()!;
    const before = d.events.length;
    component.detail.set({ ...d, events: [...d.events, { from: 'arriving', to: 'arrived', actor: 'driver', occurredAtUtc: new Date().toISOString(), reason: null }] });
    fixture.detectChanges();
    const steps = el().querySelectorAll('.rtd-step');
    expect(steps[before].classList).toContain('is-new');
    expect(steps[before - 1].classList).not.toContain('is-new');
    discardPeriodicTasks();
  }));

  it('emergency end: needs a reason, then closes the trip and tells the admin', fakeAsync(() => {
    setup('in_progress');
    expect(component.canEnd()).toBeTrue();
    component.openEnd();
    fixture.detectChanges();
    expect(el().querySelector('.rd-dialog')).not.toBeNull();

    component.submitEnd();
    fixture.detectChanges();
    expect(component.reasonError()).toBe('d3.ride.trips.errors.reasonRequired');

    component.onReasonInput('x'.repeat(501));
    component.submitEnd();
    expect(component.reasonError()).toBe('d3.ride.trips.errors.reasonTooLong');

    component.onReasonInput('بلاغ من الراكب');
    component.submitEnd();
    expect(component.busy()).toBeTrue();
    settle();
    expect(component.busy()).toBeFalse();
    expect(component.endOpen()).toBeFalse();
    expect(component.detail()!.trip.statusKey).toBe('emergency_ended');
    expect(component.canEnd()).toBeFalse();
    expect(toastr.success).toHaveBeenCalled();
    expect(el().querySelector('.rtd-ended')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('no emergency end while the trip is still looking for a captain', fakeAsync(() => {
    setup('searching');
    expect(component.canEnd()).toBeFalse();
    expect(el().textContent).not.toContain('d3.ride.trips.end.cta');
    discardPeriodicTasks();
  }));

  it('view only: without RideTrips.Manage the action is replaced by "View only"', fakeAsync(() => {
    setup('arriving', { manage: false });
    expect(component.canEnd()).toBeFalse();
    expect(component.viewOnly()).toBeTrue();
    expect(el().querySelector('.rtd-viewonly')).not.toBeNull();
    component.openEnd();
    expect(component.endOpen()).toBeFalse();
    discardPeriodicTasks();
  }));

  it('a trip that moved on meanwhile: the dialog closes, a warning shows, the trip reloads', fakeAsync(() => {
    setup('arriving');
    spyOn(api, 'emergencyEnd').and.returnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { errorCode: 'TRIP_INVALID_TRANSITION' } })));
    const get = spyOn(api, 'get').and.callThrough();
    component.openEnd();
    component.onReasonInput('بلاغ');
    component.submitEnd();
    settle();
    expect(component.endOpen()).toBeFalse();
    expect(toastr.warning).toHaveBeenCalledWith('d3.ride.trips.errors.invalidTransition');
    expect(get).toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('a missing trip shows "not found" with a way back to the list', fakeAsync(() => {
    setup('arriving', { id: 'missing' });
    expect(component.status()).toBe('notFound');
    TestBed.inject(RideTripsListMemory).params.set({ status: 'live' });
    component.back();
    expect(navigate).toHaveBeenCalledWith(['..'], jasmine.objectContaining({ queryParams: { status: 'live' } }));
    discardPeriodicTasks();
  }));

  it('the commission rule link opens the commission page on its rule, ".." in one string (BUG-5000)', fakeAsync(() => {
    setup('completed');
    component.openCommissionRule('rule-1');
    expect(navigate).toHaveBeenCalledWith(['../../pricing/commission'], jasmine.objectContaining({
      relativeTo: TestBed.inject(ActivatedRoute),
      queryParams: { tab: 'rules', rule: 'rule-1' },
    }));
    discardPeriodicTasks();
  }));

  describe('money card (BUG-4662)', () => {
    const charge = () => el().querySelector('.rtd-charged')?.textContent?.trim();
    const breakdown = () => el().querySelector('.rtd-money');
    const text = () => el().textContent ?? '';

    it('a running trip: "not charged yet", the breakdown and the "applies once it completes" note stay', fakeAsync(() => {
      setup('arriving');
      expect(charge()).toBe('d3.ride.trips.detail.money.notCharged');
      expect(breakdown()).not.toBeNull();
      expect(text()).toContain('d3.ride.trips.detail.money.driverNet');
      expect(text()).toContain('d3.ride.trips.detail.money.notChargedHint');
      expect(el().querySelector('.rtd-ended-uncharged')).toBeNull();
      discardPeriodicTasks();
    }));

    it('a completed, charged trip: "charged" and the full breakdown, no note', fakeAsync(() => {
      setup('completed');
      expect(charge()).toBe('d3.ride.trips.detail.money.charged');
      expect(breakdown()).not.toBeNull();
      expect(text()).toContain('d3.ride.trips.detail.money.driverNet');
      expect(text()).not.toContain('d3.ride.trips.detail.money.notChargedHint');
      discardPeriodicTasks();
    }));

    for (const [status, key] of [
      ['cancelled', 'notChargedCancelled'],
      ['no_show', 'notChargedNoShow'],
      ['no_captain', 'notChargedEnded'],
      ['expired', 'notChargedEnded'],
    ] as const) {
      it(`an uncharged ${status} trip: says why, hides the breakdown and the captain's net`, fakeAsync(() => {
        setup(status);
        expect(component.detail()!.money!.charged).toBeFalse();
        expect(charge()).toBe(`d3.ride.trips.detail.money.${key}`);
        expect(breakdown()).toBeNull();
        expect(text()).not.toContain('d3.ride.trips.detail.money.driverNet');
        expect(text()).not.toContain('d3.ride.trips.detail.money.notChargedHint');
        expect(el().querySelector('.rtd-ended-uncharged')?.textContent).toContain('d3.ride.trips.detail.money.endedUnchargedHint');
        discardPeriodicTasks();
      }));
    }

    it('an ended trip that was charged anyway keeps "charged" and its breakdown', fakeAsync(() => {
      setup('cancelled');
      const d = component.detail()!;
      component.detail.set({ ...d, money: { ...d.money!, charged: true } });
      fixture.detectChanges();
      expect(charge()).toBe('d3.ride.trips.detail.money.charged');
      expect(breakdown()).not.toBeNull();
      expect(el().querySelector('.rtd-ended-uncharged')).toBeNull();
      discardPeriodicTasks();
    }));

    it('emergency end turns "not charged yet" into "ended without completing" and drops the breakdown', fakeAsync(() => {
      setup('in_progress');
      expect(charge()).toBe('d3.ride.trips.detail.money.notCharged');
      component.openEnd();
      component.onReasonInput('بلاغ من الراكب');
      component.submitEnd();
      settle();
      expect(component.detail()!.trip.statusKey).toBe('emergency_ended');
      expect(charge()).toBe('d3.ride.trips.detail.money.notChargedEnded');
      expect(breakdown()).toBeNull();
      discardPeriodicTasks();
    }));
  });

  describe('end and history reasons in words (BUG-4663)', () => {
    const text = () => el().textContent ?? '';

    function withReasons(lang: 'ar' | 'en', endReason: string | null, reasons: (string | null)[]) {
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('ar', { d3: { ride: {
        trips: { reasons: { changed_mind: 'غيّر رأيه', destination_changed: 'تغيّرت الوجهة', ordered_by_mistake: 'طُلبت بالخطأ', driver_asked_to_cancel: 'طلب الكابتن الإلغاء', rider_unreachable: 'تعذّر التواصل مع الراكب', other: 'سبب آخر' } },
        safety: { driverReason: { accident: 'حادث مروري', vehicle_breakdown: 'عطل في المركبة', other: 'سبب آخر' } },
      } } }, true);
      translate.setTranslation('en', { d3: { ride: {
        trips: { reasons: { changed_mind: 'Changed their mind', destination_changed: 'Destination changed', ordered_by_mistake: 'Ordered by mistake', driver_asked_to_cancel: 'The captain asked to cancel', other: 'Other reason' } },
        safety: { driverReason: { accident: 'Traffic accident', vehicle_breakdown: 'Vehicle breakdown', other: 'Other reason' } },
      } } }, true);
      translate.use(lang);
      const d = component.detail()!;
      const base = d.events[d.events.length - 1];
      component.detail.set({
        ...d, endReason, endedBy: 'rider',
        events: reasons.map((reason) => ({ ...base, reason })),
      });
      fixture.detectChanges();
    }

    it('a cancelled trip: the key under the title and in the history is translated, never shown raw', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', 'changed_mind', ['changed_mind']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('غيّر رأيه');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('غيّر رأيه');
      expect(text()).not.toContain('changed_mind');
      discardPeriodicTasks();
    }));

    it('English: the same keys read in English', fakeAsync(() => {
      setup('cancelled');
      withReasons('en', 'changed_mind', ['destination_changed']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('Changed their mind');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('Destination changed');
      discardPeriodicTasks();
    }));

    it('free text (an emergency end reason) shows exactly as sent; an unknown key reads "Other reason", never raw (BUG-5252)', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', 'بلاغ من الراكب', ['brand_new_reason', 'Rider was rude_twice']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('بلاغ من الراكب');
      const steps = Array.from(el().querySelectorAll('.rtd-step-reason')).map((s) => s.textContent ?? '');
      expect(steps[0]).toContain('سبب آخر');
      expect(steps[0]).not.toContain('brand_new_reason');
      expect(steps[1]).toContain('Rider was rude_twice');
      discardPeriodicTasks();
    }));

    it('BUG-5252: the new cancel reasons read in words, in Arabic and English', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', 'driver_asked_to_cancel', ['ordered_by_mistake']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('طلب الكابتن الإلغاء');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('طُلبت بالخطأ');
      expect(text()).not.toContain('driver_asked_to_cancel');
      expect(text()).not.toContain('ordered_by_mistake');
      withReasons('en', 'driver_asked_to_cancel', ['ordered_by_mistake']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('The captain asked to cancel');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('Ordered by mistake');
      discardPeriodicTasks();
    }));

    it('BUG-5252: a captain emergency reason (accident, vehicle_breakdown) reads from the safety reasons', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', 'vehicle_breakdown', ['accident']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('عطل في المركبة');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('حادث مروري');
      expect(text()).not.toContain('vehicle_breakdown');
      withReasons('en', 'vehicle_breakdown', ['accident']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('Vehicle breakdown');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('Traffic accident');
      discardPeriodicTasks();
    }));

    it('BUG-5252: a reason the core sends (rider_unreachable) reads in words, not "Other reason"', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', 'rider_unreachable', ['rider_unreachable']);
      expect(el().querySelector('.rtd-note')?.textContent).toContain('تعذّر التواصل مع الراكب');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('تعذّر التواصل مع الراكب');
      expect(text()).not.toContain('سبب آخر');
      discardPeriodicTasks();
    }));

    it('BUG-5252: the relay\'s own words come first, in the banner and the history', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', 'brand_new_reason', ['brand_new_reason']);
      const d = component.detail()!;
      component.detail.set({
        ...d, endReasonText: 'الراكب غيّر الموعد',
        events: d.events.map((e) => ({ ...e, reasonText: 'الراكب غيّر الموعد' })),
      });
      fixture.detectChanges();
      expect(el().querySelector('.rtd-note')?.textContent).toContain('الراكب غيّر الموعد');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('الراكب غيّر الموعد');
      expect(text()).not.toContain('سبب آخر');
      expect(text()).not.toContain('brand_new_reason');
      discardPeriodicTasks();
    }));

    it('BUG-5252: an empty text from the relay falls back to our words', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', 'changed_mind', ['changed_mind']);
      const d = component.detail()!;
      component.detail.set({ ...d, endReasonText: '  ', events: d.events.map((e) => ({ ...e, reasonText: null })) });
      fixture.detectChanges();
      expect(el().querySelector('.rtd-note')?.textContent).toContain('غيّر رأيه');
      expect(el().querySelector('.rtd-step-reason')?.textContent).toContain('غيّر رأيه');
      discardPeriodicTasks();
    }));

    it('a step without a reason shows no "Reason" line', fakeAsync(() => {
      setup('cancelled');
      withReasons('ar', null, [null]);
      expect(el().querySelector('.rtd-step-reason')).toBeNull();
      expect(el().querySelector('.rtd-note')).toBeNull();
      discardPeriodicTasks();
    }));

    it('a change within the same status is titled once, not "X → X"', fakeAsync(() => {
      setup('in_progress');
      const d = component.detail()!;
      const base = d.events[d.events.length - 1];
      component.detail.set({ ...d, events: [{ ...base, from: 'in_progress', to: 'in_progress', reason: 'destination_changed' }] });
      fixture.detectChanges();
      const title = component.timeline()[0].title;
      expect(title).not.toContain('←');
      expect(title).not.toContain('→');
      expect(title).toContain('in_progress');
      expect(component.timeline()[0].reason).toBe('destination_changed'); // no translation loaded here → as sent
      discardPeriodicTasks();
    }));
  });

  it('a running trip refreshes on its own; a failed refresh keeps it on screen', fakeAsync(() => {
    setup('arriving');
    const get = spyOn(api, 'get').and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    tick(20_000);
    expect(get).toHaveBeenCalled();
    expect(component.status()).toBe('ready');
    get.and.returnValue(of(component.detail()!));
    discardPeriodicTasks();
  }));
});
