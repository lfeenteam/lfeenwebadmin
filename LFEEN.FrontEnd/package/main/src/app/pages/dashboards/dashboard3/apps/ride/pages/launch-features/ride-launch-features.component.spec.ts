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

  function setup(opts: { manage?: boolean; finance?: boolean; city?: string; before?: () => void } = {}) {
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    permissions = signal([
      'RideZones.View',
      ...(opts.manage === false ? [] : ['RideZones.Manage']),
      ...(opts.finance ? ['RideFinance.View'] : []),
    ]);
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
    translate.setTranslation('en', { d3: { ride: { launch: { confirm: { allBody: { one: '{{n}} of 1 city', other: '{{n}} of {{count}} cities' } } } } } });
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
    // TAS-4085: every city is a row of the table; the platform default shows its three features on top.
    expect(el().querySelectorAll('.rl-row').length).toBe(5);
    expect(el().querySelectorAll('.rl-base .rl-fchip').length).toBe(3);
    expect(el().querySelectorAll('.rl-tile.is-future').length).toBe(3);
    expect(el().querySelector('.rl-drawer')).toBeNull();
    flush();
  }));

  it('TAS-4085: the table filters, searches, sorts and shows what differs in each city', fakeAsync(() => {
    setup();
    const codes = () => Array.from(el().querySelectorAll<HTMLElement>('.rl-row')).map((r) => r.dataset['code']);
    expect(c.rowCounts()).toEqual({ all: 5, on: 4, off: 1, changed: 2 });
    el().querySelector<HTMLButtonElement>('.rl-filter[data-filter="changed"]')!.click();
    fixture.detectChanges();
    expect(codes().sort()).toEqual(['jeddah', 'makkah']);
    el().querySelector<HTMLButtonElement>('.rl-filter[data-filter="off"]')!.click();
    fixture.detectChanges();
    expect(codes()).toEqual(['makkah']);
    c.setRowFilter('all');
    c.onSearch('khalid');
    fixture.detectChanges();
    expect(codes()).toEqual(['riyadh_airport']);
    c.onSearch('riy'); // the code too
    fixture.detectChanges();
    expect(codes().sort()).toEqual(['riyadh', 'riyadh_airport']);
    c.onSearch('');
    c.setSort('state');
    c.setSort('state'); // stopped first
    fixture.detectChanges();
    expect(codes()[0]).toBe('makkah');
    const jeddah = el().querySelector<HTMLElement>('.rl-row[data-code="jeddah"]')!;
    expect(jeddah.querySelector('.rl-own')).not.toBeNull();
    expect(jeddah.querySelectorAll('.rl-pay.is-on').length).toBe(2); // card off
    flush();
  }));

  it('TAS-4085: a row opens the city in the side panel (the link keeps ?city=); previous / next follow the table', fakeAsync(() => {
    setup();
    el().querySelector<HTMLElement>('.rl-row[data-code="jeddah"]')!.click();
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { city: 'jeddah' } }));
    expect(el().querySelector('.rl-drawer')).not.toBeNull();
    expect(el().querySelector('.rl-d-pos')!.textContent).toContain('d3.ride.launch.drawer.pos');
    expect(c.drawerIndex()).toBe(1);
    c.move(1);
    fixture.detectChanges();
    expect(c.zone()!.code).toBe('riyadh_airport');
    expect(c.navDir()).toBe('next');
    c.closeCity();
    tick(300);
    fixture.detectChanges();
    expect(c.zone()).toBeNull();
    expect(el().querySelector('.rl-drawer')).toBeNull();
    flush();
  }));

  it('TAS-4085: a saved switch says «حُفظ» for a moment and lights the city row', fakeAsync(() => {
    setup({ city: 'riyadh' });
    c.togglePayment('transfer');
    settle(); tick(WAIT); fixture.detectChanges();
    expect(c.savedKey()).toBe('p:transfer');
    expect(c.flash().has('riyadh')).toBeTrue();
    tick(1400);
    fixture.detectChanges();
    expect(c.savedKey()).toBeNull();
    flush();
  }));

  it('TAS-4085: a refused save shakes the switch (and keeps its old value)', fakeAsync(() => {
    setup({ city: 'riyadh' });
    spyOn(api, 'setLaunchFlag').and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    c.togglePayment('cash');
    settle();
    expect(c.shakeKey()).toBe('p:cash');
    expect(c.paymentValues()!.cash).toBeTrue();
    flush();
  }));

  it('TAS-4085: bulk on runs one zones request per city and counts them; bulk off asks first', fakeAsync(() => {
    setup();
    const spy = spyOn(zonesApi, 'updateZone').and.callThrough();
    c.togglePick('makkah');
    c.togglePick('riyadh');
    fixture.detectChanges();
    expect(el().querySelector('.rl-bulk')).not.toBeNull();
    c.askBulk(true);
    expect(c.bulk()!.total).toBe(2);
    tick(WAIT * 3); fixture.detectChanges();
    expect(spy).toHaveBeenCalledWith('makkah', { isActive: true });
    expect(spy).toHaveBeenCalledWith('riyadh', { isActive: true });
    expect(c.bulk()!.finished).toBeTrue();
    expect(c.picked().size).toBe(0);
    expect(c.zones().find((z) => z.code === 'makkah')!.isActive).toBeTrue();
    expect(toastr.success).toHaveBeenCalled();
    tick(2000); fixture.detectChanges();
    expect(c.bulk()).toBeNull();
    c.togglePick('jeddah');
    c.askBulk(false);
    expect(c.confirm()).not.toBeNull();
    expect(c.bulk()).toBeNull();
    flush();
  }));

  it('TAS-4085: a city with its own row equal to the platform says so (no way back to the default yet)', fakeAsync(() => {
    setup({ city: 'riyadh' });
    expect(c.sameAsPlatform()).toBeFalse();
    c.toggleFeature('share');
    settle(); tick(WAIT); fixture.detectChanges();
    c.toggleFeature('share');
    settle(); tick(WAIT); fixture.detectChanges();
    expect(c.ownFeatures()).toBeTrue();
    expect(c.sameAsPlatform()).toBeTrue();
    expect(el().querySelector('.rl-g-note')).not.toBeNull();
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
    // 5 cities, Jeddah has its own row; the city word follows the plural rule of the total.
    expect(c.confirm()!.body).toBe('4 of 5 cities');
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

  it('turns a payment method on in one city with the relay\'s own row (BUG-5216)', fakeAsync(() => {
    setup({ city: 'jeddah' });
    const spy = spyOn(api, 'setLaunchFlag').and.callThrough();
    // All three methods show, not only those that have a row.
    expect(el().querySelectorAll('.rl-group-pay .rl-set').length).toBe(3);
    c.togglePayment('card');
    settle(); tick(WAIT); fixture.detectChanges();
    expect(spy).toHaveBeenCalledWith({ zoneCode: 'jeddah', categoryKey: null, paymentMethod: 'card', isEnabled: true });
    expect(c.paymentValues()!.card).toBeTrue();
    expect(toastr.success).toHaveBeenCalled();
    flush();
  }));

  it('turns a method off in a city that has no row for it yet', fakeAsync(() => {
    setup({ city: 'riyadh' });
    c.togglePayment('transfer');
    settle(); tick(WAIT); fixture.detectChanges();
    expect(c.paymentValues()).toEqual({ cash: true, transfer: false, card: true });
    expect(c.differs(c.zone()!)).toBeTrue();
    flush();
  }));

  it('shows a relay error code in words', fakeAsync(() => {
    setup({ city: 'riyadh' });
    spyOn(api, 'setLaunchFlag').and.returnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { errorCode: 'LAUNCH_FLAG_SCOPE_CONFLICT' } })));
    c.togglePayment('cash');
    settle();
    expect(toastr.error).toHaveBeenCalledWith('d3.ride.launch.errors.scopeConflict');
    flush();
  }));

  it('asks payment-settings whether cards are linked only with RideFinance.View', fakeAsync(() => {
    setup({ city: 'riyadh', before: () => spyOn(api, 'cardAvailable').and.returnValue(of(false)) });
    expect(api.cardAvailable).not.toHaveBeenCalled();
    expect(c.cardUnavailable()).toBeFalse();
    flush();
  }));

  it('a card that is not linked shows locked with «غير مربوطة»', fakeAsync(() => {
    setup({ city: 'riyadh', finance: true, before: () => spyOn(api, 'cardAvailable').and.returnValue(of(false)) });
    expect(c.cardUnavailable()).toBeTrue();
    const card = Array.from(el().querySelectorAll<HTMLElement>('.rl-group-pay .rl-set')).find((t) => t.textContent?.includes('payment.card'))!;
    expect(card.querySelector<HTMLButtonElement>('.rl-switch')!.disabled).toBeTrue();
    expect(card.textContent).toContain('d3.ride.launch.notLinked');
    flush();
  }));

  it('keeps at least one payment method in a city', fakeAsync(() => {
    setup({ city: 'jeddah' });
    const spy = spyOn(api, 'setLaunchFlag').and.callThrough();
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
    expect(el().querySelectorAll('.rl-group-feat .rl-set').length).toBe(3); // the trip features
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
