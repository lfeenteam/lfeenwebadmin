import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { RideLaunchApi, RideLaunchLocalService } from '../../services/ride-launch.service';
import { RideZonesApi, RideZonesLocalService } from '../../services/ride-zones.service';
import { RideLaunchShapeError } from '../../utils/ride-launch-normalize';
import { RideLaunchFeaturesComponent } from './ride-launch-features.component';

/** The local sources answer after 300–350 ms. */
const WAIT = 400;

describe('RideLaunchFeaturesComponent (TAS-3726)', () => {
  let fixture: ComponentFixture<RideLaunchFeaturesComponent>;
  let c: RideLaunchFeaturesComponent;
  let zonesApi: RideZonesLocalService;
  let api: RideLaunchLocalService;
  let toastr: jasmine.SpyObj<ToastrService>;
  let permissions: WritableSignal<string[]>;
  let navigate: jasmine.Spy;

  const el = (): HTMLElement => fixture.nativeElement;
  const settle = () => { fixture.detectChanges(); tick(WAIT); fixture.detectChanges(); };

  function setup(opts: { manage?: boolean; city?: string; before?: () => void } = {}) {
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    permissions = signal(opts.manage === false ? ['RideZones.View'] : ['RideZones.View', 'RideZones.Manage']);
    zonesApi = new RideZonesLocalService();
    api = new RideLaunchLocalService();
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    opts.before?.();

    TestBed.configureTestingModule({
      imports: [RideLaunchFeaturesComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideZonesApi, useValue: zonesApi },
        { provide: RideLaunchApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(opts.city ? { city: opts.city } : {}) } } },
        { provide: Router, useValue: { navigate } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { d3: { ride: { launch: { confirm: { allBody: '{{n}} of {{total}}' } } } } });
    translate.use('en');
    fixture = TestBed.createComponent(RideLaunchFeaturesComponent);
    c = fixture.componentInstance;
    settle();
  }

  it('loads the cities, the trip features and the payment methods; lists only the cities that differ', fakeAsync(() => {
    setup();
    expect(c.zonesStatus()).toBe('ready');
    expect(c.featuresStatus()).toBe('ready');
    expect(c.flagsStatus()).toBe('ready');
    // Sample data: Jeddah has its own trip features and card off; Makkah is stopped.
    expect(c.changedZones().map((z) => z.code).sort()).toEqual(['jeddah', 'makkah']);
    expect(el().querySelectorAll('.rl-qchip').length).toBe(2);
    // All cities: three trip features and the three coming features; no payment section.
    expect(el().querySelectorAll('.rl-tile:not(.is-future)').length).toBe(3);
    expect(el().querySelectorAll('.rl-tile.is-future').length).toBe(3);
    flush();
  }));

  it('opens the city from the link (?city=) and shows its own values', fakeAsync(() => {
    setup({ city: 'jeddah' });
    expect(c.zone()?.code).toBe('jeddah');
    expect(c.featureValues()).toEqual({ chat: false, share: true, sos: true });
    expect(c.ownFeatures()).toBeTrue();
    expect(c.paymentValues()).toEqual({ cash: true, transfer: true, card: false });
    flush();
  }));

  it('turning a feature off for all cities asks first, names how many cities it reaches, then saves and checks', fakeAsync(() => {
    setup();
    c.toggleFeature('chat');
    expect(c.confirm()).not.toBeNull();
    expect(c.confirm()!.body).toBe('4 of 5'); // 5 cities, Jeddah has its own row
    c.confirmRun();
    settle();
    tick(WAIT);
    fixture.detectChanges();
    expect(c.features()!.platform!.values.chat).toBeFalse();
    expect(toastr.success).toHaveBeenCalled();
    expect(toastr.error).not.toHaveBeenCalled();
    flush();
  }));

  it('a city change sends all three values, so the city keeps the others as they were', fakeAsync(() => {
    setup({ city: 'riyadh' });
    const spy = spyOn(api, 'setCityFeatures').and.callThrough();
    c.toggleFeature('share');
    settle(); tick(WAIT); fixture.detectChanges();
    expect(spy).toHaveBeenCalledWith({ zoneCode: 'riyadh', chatEnabled: true, shareEnabled: false, sosEnabled: true });
    expect(c.ownFeatures()).toBeTrue();
    flush();
  }));

  it('hiding the SOS button in a city asks first', fakeAsync(() => {
    setup({ city: 'riyadh' });
    c.toggleFeature('sos');
    expect(c.confirm()?.cta).toBe('d3.ride.launch.confirm.hide');
    c.confirm.set(null);
    expect(c.featureValues()!.sos).toBeTrue();
    flush();
  }));

  it('says so when the server did not keep the change (read back differs)', fakeAsync(() => {
    setup({ city: 'riyadh' });
    spyOn(api, 'setCityFeatures').and.returnValue(of({})); // accepted, but nothing stored
    c.toggleFeature('chat');
    settle(); tick(WAIT); fixture.detectChanges();
    expect(toastr.error).toHaveBeenCalledWith('d3.ride.launch.errors.notSaved');
    expect(toastr.success).not.toHaveBeenCalled();
    flush();
  }));

  it('turns a payment method on in one city', fakeAsync(() => {
    setup({ city: 'jeddah' });
    c.togglePayment('card');
    settle(); tick(WAIT); fixture.detectChanges();
    expect(c.paymentValues()!.card).toBeTrue();
    expect(toastr.success).toHaveBeenCalled();
    flush();
  }));

  it('keeps at least one payment method in a city', fakeAsync(() => {
    setup({ city: 'jeddah' });
    const spy = spyOn(api, 'setLaunchFlags').and.callThrough();
    c.togglePayment('cash');
    settle(); tick(WAIT); fixture.detectChanges();
    c.togglePayment('transfer'); // card is already off: this would leave none
    expect(toastr.warning).toHaveBeenCalledWith('d3.ride.launch.errors.lastMethod');
    expect(spy).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('stopping a city asks first and goes through the zones relay', fakeAsync(() => {
    setup({ city: 'riyadh' });
    const spy = spyOn(zonesApi, 'updateZone').and.callThrough();
    c.toggleCity();
    expect(spy).not.toHaveBeenCalled();
    c.confirmRun();
    settle();
    expect(spy).toHaveBeenCalledWith('riyadh', { isActive: false });
    expect(c.zone()!.isActive).toBeFalse();
    flush();
  }));

  it('a missing payment relay hides only that part; the rest still works', fakeAsync(() => {
    setup({ city: 'jeddah', before: () => spyOn(api, 'launchFlags').and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 }))) });
    expect(c.flagsStatus()).toBe('missing');
    expect(c.featuresStatus()).toBe('ready');
    expect(el().querySelector('.rl-part')).not.toBeNull();
    expect(el().querySelectorAll('.rl-tile').length).toBe(3); // the trip features
    flush();
  }));

  it('an answer in a shape it can not read is treated as missing, not guessed', fakeAsync(() => {
    setup({ before: () => spyOn(api, 'cityFeatures').and.returnValue(throwError(() => new RideLaunchShapeError('city-features'))) });
    expect(c.featuresStatus()).toBe('missing');
    expect(c.zonesStatus()).toBe('ready');
    flush();
  }));

  it('without RideZones.Manage the switches are shown but locked', fakeAsync(() => {
    setup({ manage: false, city: 'jeddah' });
    const switches = Array.from(el().querySelectorAll<HTMLButtonElement>('.rl-switch'));
    expect(switches.length).toBeGreaterThan(0);
    expect(switches.every((s) => s.disabled)).toBeTrue();
    expect(el().querySelector('.rd-alert.is-info')).not.toBeNull();
    flush();
  }));

  it('a refused page (403 on the zones) shows the no-permission state', fakeAsync(() => {
    setup({ before: () => spyOn(zonesApi, 'listZones').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))) });
    expect(c.zonesStatus()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    flush();
  }));
});
