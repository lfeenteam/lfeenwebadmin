import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../services/login/login.service';
import { RideTripPassenger } from '../interfaces/ride-trips.model';
import { RideTripsApi, RideTripsListMemory, RideTripsLocalService } from '../services/ride-trips.service';
import { toPassengerPhone, toTripDetail } from '../utils/ride-trips-normalize';
import { RideTripDetailComponent } from '../pages/trips/detail/ride-trip-detail.component';
import { RideTripPassengerComponent } from './ride-trip-passenger.component';

/**
 * TAS-4127: «رحلة لشخص آخر» — who booked the trip and who is in the car, in the trip page and the
 * SOS report. The full number is read only on "Show number" (RideTrips.Manage) and never kept.
 */

const PASSENGER: RideTripPassenger = { name: 'أم سارة العتيبي', phoneMasked: '05****4567', messageStatusKey: 'sent', messagesLeft: 2 };
const RAW_PASSENGER = { name: 'أم سارة العتيبي', phoneMasked: '05****4567', messageStatusKey: 'SENT', canResend: false, resendAtUtc: null, messagesLeft: 2 };

describe('TAS-4127 passenger: reading the relay', () => {
  it('reads the passenger beside the trip (the relay note) and inside it (the Ride guide)', () => {
    const beside = toTripDetail({ trip: { tripId: 't1' }, rider: { name: 'سارة' }, isForAnotherPerson: true, passenger: RAW_PASSENGER }, 't1');
    const inside = toTripDetail({ trip: { tripId: 't1', isForAnotherPerson: true, passenger: RAW_PASSENGER }, rider: { name: 'سارة' } }, 't1');
    for (const d of [beside, inside]) {
      expect(d.passenger).toEqual(PASSENGER);
      expect(d.rider?.name).toBe('سارة');
    }
  });

  it('a trip for the account holder reads exactly as before (no passenger key at all)', () => {
    const none = toTripDetail({ trip: { tripId: 't1' }, rider: { name: 'سارة' } }, 't1');
    const nulled = toTripDetail({ trip: { tripId: 't1' }, isForAnotherPerson: false, passenger: null }, 't1');
    const flagOff = toTripDetail({ trip: { tripId: 't1' }, isForAnotherPerson: false, passenger: RAW_PASSENGER }, 't1');
    const empty = toTripDetail({ trip: { tripId: 't1' }, passenger: { name: '', phoneMasked: '' } }, 't1');
    for (const d of [none, nulled, flagOff, empty]) expect('passenger' in d).toBeFalse();
  });

  it('reads passenger-phone flat or in a data envelope; no number = nothing', () => {
    expect(toPassengerPhone({ name: 'أم سارة', phone: '+966551234567' })).toEqual({ name: 'أم سارة', phone: '+966551234567' });
    expect(toPassengerPhone({ isSuccess: true, data: { name: 'أم سارة', phone: '+966551234567' } })?.phone).toBe('+966551234567');
    expect(toPassengerPhone({ name: 'أم سارة' })).toBeNull();
    expect(toPassengerPhone(null)).toBeNull();
  });
});

describe('TAS-4127 RideTripPassengerComponent', () => {
  let fixture: ComponentFixture<RideTripPassengerComponent>;
  let phoneSpy: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement;
  const text = (sel: string) => el().querySelector(sel)?.textContent?.trim() ?? '';

  function setup(opts: { canReveal?: boolean; passenger?: RideTripPassenger; answer?: 'ok' | '404' | '403' | '500' } = {}) {
    const answer = opts.answer ?? 'ok';
    phoneSpy = jasmine.createSpy('passengerPhone').and.callFake(() => {
      if (answer === 'ok') return of({ name: 'أم سارة العتيبي', phone: '+966551234567' });
      const status = Number(answer);
      const errorCode = status === 404 ? 'RIDE_PASSENGER_PHONE_NOT_KEPT' : null;
      return throwError(() => new HttpErrorResponse({ status, error: { errorCode, message: '' } }));
    });
    TestBed.configureTestingModule({
      imports: [RideTripPassengerComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [{ provide: RideTripsApi, useValue: { passengerPhone: phoneSpy } }],
    });
    fixture = TestBed.createComponent(RideTripPassengerComponent);
    fixture.componentRef.setInput('tripId', 'trip-1');
    fixture.componentRef.setInput('passenger', opts.passenger ?? PASSENGER);
    fixture.componentRef.setInput('canReveal', opts.canReveal ?? true);
    fixture.detectChanges();
  }

  it('shows the name and the masked number, and asks for nothing on open', () => {
    setup();
    expect(text('.rtp-name')).toBe('أم سارة العتيبي');
    expect(text('.rtp-phone')).toBe('05****4567');
    expect(el().querySelector('.rtp-reveal')).not.toBeNull();
    expect(phoneSpy).not.toHaveBeenCalled();
  });

  it('"Show number" asks once, shows the full number with Copy, and says the view was logged', () => {
    setup();
    (el().querySelector('.rtp-reveal') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(phoneSpy).toHaveBeenCalledOnceWith('trip-1');
    expect(text('.rtp-phone')).toBe('+966551234567');
    expect(el().querySelector('.rtp-reveal')).toBeNull();
    expect(el().querySelector('.rtp-copy')).not.toBeNull();
    expect(text('.rtp-note')).toBe('d3.ride.trips.passenger.logged');
    fixture.componentInstance.reveal();
    expect(phoneSpy).toHaveBeenCalledTimes(1);
  });

  it('without RideTrips.Manage: masked number only, no button, never asks', () => {
    setup({ canReveal: false });
    expect(el().querySelector('.rtp-reveal')).toBeNull();
    expect(text('.rtp-note')).toBe('d3.ride.trips.passenger.needsManage');
    fixture.componentInstance.reveal();
    expect(phoneSpy).not.toHaveBeenCalled();
  });

  it('404 RIDE_PASSENGER_PHONE_NOT_KEPT says the number is no longer kept and drops the button', () => {
    setup({ answer: '404' });
    (el().querySelector('.rtp-reveal') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text('.rtp-note')).toBe('d3.ride.trips.passenger.notKept');
    expect(text('.rtp-phone')).toBe('05****4567');
    expect(el().querySelector('.rtp-reveal')).toBeNull();
  });

  it('403 says no permission; another error lets the admin try again', () => {
    setup({ answer: '403' });
    (el().querySelector('.rtp-reveal') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text('.rtp-note')).toBe('d3.ride.trips.passenger.forbidden');
    expect(el().querySelector('.rtp-reveal')).toBeNull();

    TestBed.resetTestingModule();
    setup({ answer: '500' });
    (el().querySelector('.rtp-reveal') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text('.rtp-note')).toBe('d3.ride.trips.passenger.error');
    expect(el().querySelector('.rtp-reveal')).not.toBeNull();
  });

  it('another trip drops the number read for the last one', () => {
    setup();
    fixture.componentInstance.reveal();
    fixture.detectChanges();
    expect(text('.rtp-phone')).toBe('+966551234567');
    fixture.componentRef.setInput('tripId', 'trip-2');
    fixture.detectChanges();
    expect(text('.rtp-phone')).toBe('05****4567');
    expect(el().querySelector('.rtp-reveal')).not.toBeNull();
  });

  it('the message status: known keys get words and a tone; unknown keys show no chip', () => {
    setup({ passenger: { ...PASSENGER, messageStatusKey: 'failed', messagesLeft: 0 } });
    const chip = el().querySelector('.rtp-status')!;
    expect(chip.textContent?.trim()).toBe('d3.ride.trips.passenger.status.failed');
    expect(chip.classList).toContain('is-danger');

    fixture.componentRef.setInput('passenger', { ...PASSENGER, messageStatusKey: 'something_new' });
    fixture.detectChanges();
    expect(el().querySelector('.rtp-status')).toBeNull();
  });
});

describe('TAS-4127 trip page: who booked and who is in the car', () => {
  const WAIT = 350;
  let fixture: ComponentFixture<RideTripDetailComponent>;
  let permissions: WritableSignal<string[]>;
  const el = (): HTMLElement => fixture.nativeElement;

  function open(pick: (api: RideTripsLocalService) => string, manage = true) {
    const api = new RideTripsLocalService();
    permissions = signal(manage ? ['RideTrips.View', 'RideTrips.Manage'] : ['RideTrips.View']);
    TestBed.configureTestingModule({
      imports: [RideTripDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideTripsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tripId: pick(api) })), snapshot: { queryParamMap: convertToParamMap({}) } } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: LoginService, useValue: { permissions } },
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
        RideTripsListMemory,
      ],
    });
    fixture = TestBed.createComponent(RideTripDetailComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('a trip booked for someone else shows both people and the passenger block', fakeAsync(() => {
    open((api) => api.ids()[5]);
    expect(fixture.componentInstance.detail()?.passenger?.name).toBe('أم سارة العتيبي');
    expect(el().querySelector('.rtd-for-other')).not.toBeNull();
    expect(el().textContent).toContain('d3.ride.trips.passenger.bookedBy');
    const block = el().querySelector('app-ride-trip-passenger');
    expect(block).not.toBeNull();
    expect(block!.querySelector('.rtp-reveal')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('view-only admins see the passenger without "Show number"', fakeAsync(() => {
    open((api) => api.ids()[5], false);
    expect(el().querySelector('app-ride-trip-passenger')).not.toBeNull();
    expect(el().querySelector('.rtp-reveal')).toBeNull();
    discardPeriodicTasks();
  }));

  it('a trip for the account holder looks as before', fakeAsync(() => {
    open((api) => api.ids()[0]);
    expect(fixture.componentInstance.detail()?.passenger).toBeUndefined();
    expect(el().querySelector('app-ride-trip-passenger')).toBeNull();
    expect(el().querySelector('.rtd-for-other')).toBeNull();
    expect(el().textContent).toContain('d3.ride.trips.cols.rider');
    discardPeriodicTasks();
  }));
});
