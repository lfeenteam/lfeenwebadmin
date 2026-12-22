import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { RidePricingApi, RidePricingLocalService } from '../../services/ride-pricing.service';
import { RidePricingComponent } from './ride-pricing.component';

const WAIT = 350;

describe('RidePricingComponent (TAS-3596)', () => {
  let fixture: ComponentFixture<RidePricingComponent>;
  let component: RidePricingComponent;
  let api: RidePricingLocalService;
  let toastr: jasmine.SpyObj<ToastrService>;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let permissions: WritableSignal<string[]>;

  const el = (): HTMLElement => fixture.nativeElement;
  const settle = () => {
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  };

  function setup(opts: { manage?: boolean } = {}, tweak?: (a: RidePricingLocalService) => void) {
    api = new RidePricingLocalService();
    tweak?.(api);
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    query = new BehaviorSubject(convertToParamMap({}));
    permissions = signal(opts.manage === false ? ['RidePricing.View'] : ['RidePricing.View', 'RidePricing.Manage']);
    TestBed.configureTestingModule({
      imports: [RidePricingComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RidePricingApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: query } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.callFake((_: unknown, extras: any) => {
          const current = Object.fromEntries(query.value.keys.map((k) => [k, query.value.get(k)]));
          const next = { ...current, ...extras.queryParams };
          query.next(convertToParamMap(Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined))));
          return Promise.resolve(true);
        }) } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
      ],
    });
    fixture = TestBed.createComponent(RidePricingComponent);
    component = fixture.componentInstance;
    // Two answers in a row: zones + categories, then the chosen zone's versions.
    settle();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('shows each category\'s running price for the zone, with an example trip and the next version', fakeAsync(() => {
    setup();
    expect(component.status()).toBe('ready');
    expect(component.zone()).toBe('riyadh');
    const economy = component.currentRows().find((r) => r.option.code === 'economy')!;
    expect(economy.current?.perKmHalalas).toBe(150);
    expect(economy.example).toBe(2600); // 5 + 1.5 × 10 + 0.3 × 20
    expect(economy.next?.perKmHalalas).toBe(175); // scheduled in 10 days
    // One row per category (the header row aside); the panel is closed until a row is opened.
    expect(el().querySelectorAll('.rp-row:not(.rp-row-head)').length).toBe(4);
    expect(el().querySelector('.rp-side')).toBeNull();
    // Summary: 3 of 4 categories priced (luxury isn't), one scheduled change.
    expect(component.summary().priced).toBe(3);
    expect(component.summary().total).toBe(4);
    expect(component.summary().scheduled).toBe(1);
    // Amounts carry the riyal sign, not "ر.س" text.
    expect(el().querySelector('.rp-price app-ride-riyal')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('history: newest first, states, and each amount compared with the version before', fakeAsync(() => {
    setup();
    const h = component.history();
    expect(h.map((x) => x.state)).toEqual(['scheduled', 'current', 'past', 'past']);
    expect(h.map((x) => x.version)).toEqual([4, 3, 2, 1]);
    expect(h[0].cells[1].delta).toBe(25); // per km 1.50 → 1.75
    expect(h[1].cells[0].delta).toBe(50); // base 4.50 → 5.00
    expect(h[3].cells.every((c) => c.delta === 0)).toBeTrue(); // the first version
    // Each version lists only what it changed; the first changed nothing (its amounts are shown above).
    expect(h[0].changes).toEqual([{ field: 'perKm', from: '1.50', to: '1.75', delta: 25 }]);
    expect(h[3].changes).toEqual([]);
    component.setCategory('comfort');
    fixture.detectChanges();
    expect(component.history().length).toBe(2);
    discardPeriodicTasks();
  }));

  it('asks the relay for one zone at a time: on load, and again when the zone changes', fakeAsync(() => {
    let list!: jasmine.Spy;
    setup({}, (a) => (list = spyOn(a, 'list').and.callThrough()));
    expect(list).toHaveBeenCalledWith('riyadh');
    component.setZone('jeddah');
    expect(component.rulesLoading()).toBeTrue();
    tick(WAIT);
    fixture.detectChanges();
    expect(list).toHaveBeenCalledWith('jeddah');
    expect(component.rulesLoading()).toBeFalse();
    expect(component.zone()).toBe('jeddah');
    expect(component.rules().every((r) => r.zoneCode === 'jeddah')).toBeTrue();
    // The same zone again sends nothing.
    list.calls.reset();
    component.setZone('jeddah');
    expect(list).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('without the zones list, every zone loads once and switching zones sends nothing', fakeAsync(() => {
    let list!: jasmine.Spy;
    setup({}, (a) => {
      spyOn(a, 'options').and.returnValue(of({ zones: [], categories: [] }));
      list = spyOn(a, 'list').and.callThrough();
    });
    expect(list).toHaveBeenCalledWith(null);
    expect(component.zones().map((z) => z.code)).toEqual(['riyadh', 'jeddah']);
    list.calls.reset();
    component.setZone('jeddah');
    expect(list).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('lists every active category (one without prices shows "not priced"); a stopped one without prices is left out', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'options').and.returnValue(of({
      zones: [{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }],
      categories: [
        { code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', isActive: true },
        { code: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort', isActive: true },
        { code: 'old', nameAr: 'قديمة', nameEn: 'Old', isActive: false },
      ],
    })));
    const codes = component.currentRows().map((r) => r.option.code);
    expect(codes).toContain('comfort');
    expect(codes).not.toContain('old');
    // family_xl has versions in Riyadh but isn't in the list: it still shows (by its key).
    expect(codes).toContain('family_xl');
    discardPeriodicTasks();
  }));

  it('a row opens its side panel: price, written breakdown, next change, history; Esc closes it', fakeAsync(() => {
    setup();
    component.openPanel('economy');
    fixture.detectChanges();
    expect(el().querySelector('.rp-side')).not.toBeNull();
    const pc = component.panelCalc()!;
    expect(pc.total).toBe('26.00'); // 5 + 1.5 × 10 + 0.3 × 20
    expect(pc.kmPart).toBe('15.00');
    expect(pc.minPart).toBe('6.00');
    // Unit tests load no translation file, so only check that the change is described.
    expect(pc.next?.changes).toBeTruthy();
    expect(pc.next?.total).toBe('28.50'); // with 1.75 / km
    expect(el().querySelectorAll('.rp-side .rp-version').length).toBe(4);
    component.onEscape();
    fixture.detectChanges();
    expect(el().querySelector('.rp-side')).toBeNull();
    // An unpriced category has no panel (its row offers "add prices").
    component.openPanel('luxury');
    fixture.detectChanges();
    expect(component.panelRow()).toBeNull();
    discardPeriodicTasks();
  }));

  it('the example trip steppers re-price every row; the filter narrows the list', fakeAsync(() => {
    setup();
    const economy = () => component.currentRows().find((r) => r.option.code === 'economy')!;
    expect(economy().example).toBe(2600);
    component.stepKm(1); // 11 km
    component.stepMin(-5); // 15 min
    expect(economy().example).toBe(500 + 150 * 11 + 30 * 15);
    component.setShow('unpriced');
    fixture.detectChanges();
    expect(component.visibleRows().map((r) => r.option.code)).toEqual(['luxury']);
    expect(component.filterCounts()).toEqual({ all: 4, priced: 3, unpriced: 1 });
    discardPeriodicTasks();
  }));

  it('new version: starts from the running amounts, previews the price, saves and reloads', fakeAsync(() => {
    setup();
    component.openNew();
    fixture.detectChanges();
    expect(el().querySelector('.rp-drawer')).not.toBeNull();
    expect(component.form().perKm).toBe('1.50');
    component.setAmount('perKm', '2');
    expect(component.delta('perKm')).toBe('+0.50');
    expect(component.preview().newPrice).toBe('31.00'); // 5 + 20 + 6
    expect(component.preview().oldPrice).toBe('26.00');
    expect(component.preview().diffText).toBe('+5.00');

    const create = spyOn(api, 'create').and.callThrough();
    component.save();
    settle();
    expect(create).toHaveBeenCalledWith(jasmine.objectContaining({ zoneCode: 'riyadh', categoryKey: 'economy', perKmHalalas: 200, effectiveFromUtc: null }));
    expect(component.drawerOpen()).toBeFalse();
    expect(toastr.success).toHaveBeenCalled();
    tick(WAIT);
    expect(component.currentRows().find((r) => r.option.code === 'economy')!.current?.perKmHalalas).toBe(200);
    discardPeriodicTasks();
  }));

  it('refuses bad amounts and a past start time before sending', fakeAsync(() => {
    setup();
    component.openNew();
    const create = spyOn(api, 'create').and.callThrough();
    component.setAmount('minimum', '0');
    component.save();
    expect(component.formError()?.target).toBe('amounts');
    component.setAmount('minimum', '15');
    component.setAmount('base', '1.234');
    component.save();
    expect(component.formError()?.target).toBe('amounts');
    component.setAmount('base', '5');
    component.setWhen('later');
    component.setAt('2020-01-01T00:00');
    component.save();
    expect(component.formError()?.target).toBe('effectiveFrom');
    expect(create).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('a later start: the calendar day + the time menu, read as Riyadh time and sent as UTC', fakeAsync(() => {
    setup();
    component.openNew();
    component.setWhen('later');
    component.setAtDay('2099-01-01');
    component.setAtTime('09:00');
    expect(component.form().at).toBe('2099-01-01T09:00');
    expect(component.effectiveFromUtc()).toBe('2099-01-01T06:00:00.000Z'); // 09:00 Riyadh = 06:00 UTC
    expect(component.times().every((t) => !t.past)).toBeTrue(); // a future day: every hour is open
    component.setAtDay(component.todayRiyadh());
    // Today: at least midnight has already gone.
    expect(component.times()[0].past).toBeTrue();
    discardPeriodicTasks();
  }));

  it('a conflict from the relay keeps the panel open with "try again"', fakeAsync(() => {
    setup();
    component.openNew();
    spyOn(api, 'create').and.returnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { errorCode: 'PRICING_RULE_VERSION_CONFLICT' } })));
    component.save();
    fixture.detectChanges();
    expect(component.drawerOpen()).toBeTrue();
    expect(component.formError()).toEqual({ target: 'conflict', key: 'd3.ride.pricing.errors.versionConflict' });
    discardPeriodicTasks();
  }));

  it('view only without RidePricing.Manage', fakeAsync(() => {
    setup({ manage: false });
    expect(component.canManage()).toBeFalse();
    expect(el().querySelector('.rp-viewonly')).not.toBeNull();
    component.openNew();
    expect(component.drawerOpen()).toBeFalse();
    discardPeriodicTasks();
  }));

  it('shows the no-permission state on 403', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'list').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(component.status()).toBe('forbidden');
    discardPeriodicTasks();
  }));
});
