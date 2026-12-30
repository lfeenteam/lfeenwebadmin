import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError, timer } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../../services/login/login.service';
import { RideZonesApi, RideZonesLocalService } from '../../services/ride-zones.service';
import { RideZonesComponent } from './ride-zones.component';

/** The local source answers after 350 ms. */
const WAIT = 400;

describe('RideZonesComponent (TAS-3541)', () => {
  let fixture: ComponentFixture<RideZonesComponent>;
  let component: RideZonesComponent;
  let api: RideZonesLocalService;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let permissions: WritableSignal<string[]>;

  const el = (): HTMLElement => fixture.nativeElement;
  const text = () => el().textContent ?? '';
  const click = (selector: string) => {
    (el().querySelector(selector) as HTMLElement).click();
    fixture.detectChanges();
  };

  /**
   * manage: 'permission' (default) = an admin with RideZones.Manage; 'none' = RideZones.View only;
   * 'local' = local-data mode (anyone manages). The data always comes from the local source here.
   */
  function setup(opts: { tab?: string; manage?: 'local' | 'permission' | 'none' } = {}) {
    const manage = opts.manage ?? 'permission';
    query = new BehaviorSubject(convertToParamMap(opts.tab ? { tab: opts.tab } : {}));
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    permissions = signal<string[]>(manage === 'permission' ? ['RideZones.View', 'RideZones.Manage'] : ['RideZones.View']);
    api = new RideZonesLocalService();

    TestBed.configureTestingModule({
      imports: [RideZonesComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideZonesApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: query } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.callFake((_: unknown, extras: any) => {
          query.next(convertToParamMap(extras?.queryParams?.tab ? { tab: extras.queryParams.tab } : {}));
          return Promise.resolve(true);
        }) } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
        // The map never loads in unit tests; the page must work without it.
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });

    fixture = TestBed.createComponent(RideZonesComponent);
    component = fixture.componentInstance;
    (component as any).localData = manage === 'local';
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    tick(1000); // count-up / flash timers
    fixture.detectChanges();
  }

  it('shows the zones list beside the map (design A-016), sorted by code', fakeAsync(() => {
    setup();
    expect(component.status()).toBe('ready');
    expect(el().querySelectorAll('#rz-panel-zones .rz-item').length).toBe(5);
    expect(component.zones().map((z) => z.code)).toEqual(['dammam', 'jeddah', 'makkah', 'riyadh', 'riyadh_airport']);
    expect(el().querySelector('#rz-panel-zones .rz-map-card app-ride-zones-map')).not.toBeNull();
    expect(el().querySelectorAll('.rz-map-chip').length).toBe(5);
    // The edit icon is always there, not only on hover.
    expect(el().querySelectorAll('.rz-item .rz-icon-btn.is-quiet').length).toBe(5);
    flush();
  }));

  it('the counts under the title follow a language switch without a reload', fakeAsync(() => {
    setup();
    const translate = TestBed.inject(TranslateService);
    const pills = (lang: 'ar' | 'en') => ({
      d3: { ride: { zones: { pills: {
        zones: { other: lang === 'en' ? '{{n}} zones' : '{{n}} مناطق' },
        active: { other: lang === 'en' ? '{{n}} active' : '{{n}} مفعّلة' },
        coverage: lang === 'en' ? 'About {{n}} km² covered' : 'تغطية نحو {{n}} كم²',
      } } } },
    });
    translate.setTranslation('en', pills('en'));
    translate.setTranslation('ar', pills('ar'));
    const texts = () => Array.from(el().querySelectorAll('.rz-pills .rz-pill')).map((p) => p.textContent?.trim());
    // The count-up runs on requestAnimationFrame, which fakeAsync's clock doesn't drive: show final counts.
    component.countUp.set(1);

    // BUG-4624: the page opens in Arabic, then the header switches it to English (no reload).
    translate.use('ar');
    fixture.detectChanges();
    expect(texts()[0]).toBe('5 مناطق');
    expect(texts()[1]).toContain('مفعّلة');
    expect(texts()[2]).toContain('تغطية');

    translate.use('en');
    fixture.detectChanges();
    expect(texts()[0]).toBe('5 zones');
    expect(texts()[1]).toContain('active');
    expect(texts()[2]).toContain('covered');
    expect(texts().join(' ')).not.toMatch(/[؀-ۿ]/);

    translate.use('ar'); // and back again
    fixture.detectChanges();
    expect(texts()[0]).toBe('5 مناطق');
    expect(texts()[2]).toContain('تغطية');
    flush();
  }));

  it('the vehicle categories counts follow a language switch too (BUG-4624)', fakeAsync(() => {
    setup({ tab: 'categories' });
    const translate = TestBed.inject(TranslateService);
    const pills = (lang: 'ar' | 'en') => ({
      d3: { ride: { zones: { pills: {
        categories: { other: lang === 'en' ? '{{n}} categories' : '{{n}} فئات' },
        active: { other: lang === 'en' ? '{{n}} active' : '{{n}} مفعّلة' },
        everywhere: lang === 'en' ? 'Same categories in every zone' : 'الفئات نفسها في جميع المناطق',
      } } } },
    });
    translate.setTranslation('en', pills('en'));
    translate.setTranslation('ar', pills('ar'));
    const texts = () => Array.from(el().querySelectorAll('.rz-pills .rz-pill')).map((p) => p.textContent?.trim() ?? '');
    component.countUp.set(1);

    translate.use('ar');
    fixture.detectChanges();
    expect(texts()[2]).toBe('الفئات نفسها في جميع المناطق');

    translate.use('en');
    fixture.detectChanges();
    expect(texts()[0]).toContain('categories');
    expect(texts()[1]).toContain('active');
    expect(texts()[2]).toBe('Same categories in every zone');
    flush();
  }));

  it('the status switch knob stays inside its track in Arabic and English', fakeAsync(() => {
    setup();
    // A stale dir="ltr" higher up must not move the knob of an Arabic page.
    document.body.setAttribute('dir', 'ltr');
    try {
      for (const dir of ['rtl', 'ltr'] as const) {
        el().setAttribute('dir', dir);
        fixture.detectChanges();
        const sw = el().querySelector('.rz-switch.is-on') as HTMLElement;
        const knob = sw.querySelector('.rz-knob') as HTMLElement;
        knob.style.transition = 'none';
        const s = sw.getBoundingClientRect();
        const k = knob.getBoundingClientRect();
        expect(k.left).toBeGreaterThanOrEqual(s.left);
        expect(k.right).toBeLessThanOrEqual(s.right);
        const knobCentre = k.left + k.width / 2;
        const trackCentre = s.left + s.width / 2;
        // "On" = the knob at the end side: left in Arabic, right in English.
        expect(dir === 'rtl' ? knobCentre < trackCentre : knobCentre > trackCentre).toBeTrue();
      }
    } finally {
      document.body.removeAttribute('dir');
    }
    flush();
  }));

  it('an "on" switch and the radius fill follow the theme, never the card colour (BUG-4656)', fakeAsync(() => {
    setup();
    // The two palettes the switch and slider read (values from assets/scss/d3/_palette.scss).
    const themes = {
      light: { paper: '#FFFFFF', ink: '#111110', line: '#D6D6D0', track: 'rgb(17, 17, 16)', knob: 'rgb(255, 255, 255)' },
      dark: { paper: '#171717', ink: '#F0F0EF', line: '#3A3A35', track: 'rgb(240, 240, 239)', knob: 'rgb(23, 23, 23)' },
    };
    for (const [name, t] of Object.entries(themes)) {
      el().style.setProperty('--d3-ink-0', t.paper);
      el().style.setProperty('--d3-ink-900', t.ink);
      el().style.setProperty('--d3-ink-300', t.line);
      fixture.detectChanges();
      const sw = el().querySelector('.rz-switch.is-on') as HTMLElement;
      const knob = sw.querySelector('.rz-knob') as HTMLElement;
      sw.style.transition = 'none';
      expect(getComputedStyle(sw).backgroundColor).withContext(`${name} track`).toBe(t.track);
      expect(getComputedStyle(knob).backgroundColor).withContext(`${name} knob`).toBe(t.knob);
      // A stopped switch keeps its quiet track and white knob.
      const off = el().querySelector('.rz-switch:not(.is-on)') as HTMLElement | null;
      if (off) expect(getComputedStyle(off.querySelector('.rz-knob') as HTMLElement).backgroundColor).toBe('rgb(255, 255, 255)');
    }

    // Edit Jeddah-like radius 30: the slider is ours (no browser accent) and knows how far to fill.
    component.openEdit('zone', component.zones()[0]);
    component.zoneForm.controls.radiusKm.setValue('30');
    fixture.detectChanges();
    const range = el().querySelector('.rz-range') as HTMLInputElement;
    expect(getComputedStyle(range).appearance).toBe('none');
    expect(parseFloat(range.style.getPropertyValue('--rz-p'))).toBeCloseTo((30 - 0.5) / 199.5, 4);
    component.zoneForm.controls.radiusKm.setValue('200');
    fixture.detectChanges();
    expect(parseFloat(range.style.getPropertyValue('--rz-p'))).toBe(1);
    flush();
  }));

  it('picks a zone from the list or a chip, and lets it go on a second click (nothing opens)', fakeAsync(() => {
    setup();
    click('.rz-item .rz-item-main'); // dammam
    expect(component.selectedCode()).toBe('dammam');
    expect(el().querySelector('.rz-item.is-selected')).not.toBeNull();
    expect(el().querySelector('.rz-map-chip[aria-pressed="true"]')).not.toBeNull();
    expect(component.drawer()).toBeNull();
    click('.rz-map-chip'); // dammam again
    expect(component.selectedCode()).toBeNull();
    flush();
  }));

  it('opens the centred dialog, with the map, when editing a zone', fakeAsync(() => {
    setup();
    click('.rz-item .rz-icon-btn.is-quiet'); // dammam
    expect(component.drawer()?.mode).toBe('edit');
    expect(component.zoneForm.controls.code.value).toBe('dammam');
    expect(el().querySelector('.rz-dialog.is-wide app-ride-zones-map')).not.toBeNull();
    flush();
  }));

  it('searches the list by name or code', fakeAsync(() => {
    setup();
    component.query.set('رياض');
    fixture.detectChanges();
    expect(component.visibleZones().map((z) => z.code)).toEqual(['riyadh']);
    component.query.set('AIRPORT');
    expect(component.visibleZones().map((z) => z.code)).toEqual(['riyadh_airport']);
    component.query.set('nothing');
    fixture.detectChanges();
    expect(el().querySelector('#rz-panel-zones .rz-empty')).not.toBeNull();
    flush();
  }));

  it('opens the categories tab from the URL: the order list, and the phone showing active ones only', fakeAsync(() => {
    setup({ tab: 'categories' });
    expect(component.tab()).toBe('categories');
    const rows = el().querySelectorAll('.rz-cat-row');
    expect(rows.length).toBe(4);
    // Stopped categories are dimmed and marked hidden from riders.
    expect(rows[3].classList).toContain('is-off');
    const phone = Array.from(el().querySelectorAll('.rz-phone-opt strong')).map((n) => n.textContent?.trim());
    expect(phone).toEqual(['اقتصادي', 'كومفورت', 'عائلي XL']);
    // A category's dialog has no map, and shows the rider's preview as the admin types.
    component.openAdd();
    component.categoryForm.patchValue({ nameAr: 'فان', seats: '7' });
    fixture.detectChanges();
    expect(el().querySelector('.rz-dialog.is-cat')).not.toBeNull();
    expect(el().querySelector('.rz-dialog app-ride-zones-map')).toBeNull();
    expect(el().querySelector('.rz-preview-opt')?.textContent).toContain('فان');
    flush();
  }));

  it('moves a category up by swapping sortOrder with its neighbour (two PUTs)', fakeAsync(() => {
    setup({ tab: 'categories' });
    const spy = spyOn(api, 'updateCategory').and.callThrough();
    const comfort = component.categories().find((c) => c.key === 'comfort')!; // order 2
    component.move(comfort, -1);
    tick(WAIT * 2);
    fixture.detectChanges();
    expect(spy.calls.allArgs()).toEqual([['comfort', { sortOrder: 1 }], ['economy', { sortOrder: 2 }]]);
    expect(component.categories().map((c) => c.key).slice(0, 2)).toEqual(['comfort', 'economy']);
    expect(toastr.success).toHaveBeenCalled();
    // The first can't move up, the last can't move down.
    expect((el().querySelector('.rz-cat-row .rz-move') as HTMLButtonElement).disabled).toBeTrue();
    flush();
  }));

  it('keeps the tab in the URL', fakeAsync(() => {
    setup();
    click('#rz-tab-categories');
    tick();
    fixture.detectChanges();
    expect(TestBed.inject(Router).navigate).toHaveBeenCalled();
    expect(component.tab()).toBe('categories');
    flush();
  }));

  it('shows a view-only page without RideZones.Manage', fakeAsync(() => {
    setup({ manage: 'none' });
    expect(component.canManage()).toBeFalse();
    expect(el().querySelector('.rz-head .rz-btn')).toBeNull();
    expect(el().querySelector('.rz-switch')).toBeNull();
    expect(el().querySelectorAll('.rz-item .rz-pill').length).toBe(5);
    expect(el().querySelector('.rz-icon-btn.is-quiet')).toBeNull();
    flush();
  }));

  it('lets RideZones.Manage add and stop when the API is used', fakeAsync(() => {
    setup({ manage: 'permission' });
    expect(component.canManage()).toBeTrue();
    expect(el().querySelector('.rz-head .rz-btn')).not.toBeNull();
    flush();
  }));

  it('asks before stopping a zone, then stops it with isActive only', fakeAsync(() => {
    setup();
    const spy = spyOn(api, 'updateZone').and.callThrough();
    click('.rz-item .rz-switch'); // dammam, active
    expect(component.confirm()?.id).toBe('dammam');
    expect(spy).not.toHaveBeenCalled();
    (document.querySelector('.rz-confirm .rz-btn-danger') as HTMLElement).click();
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    expect(spy).toHaveBeenCalledWith('dammam', { isActive: false });
    expect(component.zones().find((z) => z.code === 'dammam')!.isActive).toBeFalse();
    expect(toastr.success).toHaveBeenCalled();
    flush();
  }));

  it('starts a stopped zone without asking', fakeAsync(() => {
    setup();
    const makkah = component.zones().find((z) => z.code === 'makkah')!;
    component.toggle('zone', makkah);
    expect(component.confirm()).toBeNull();
    tick(WAIT);
    expect(component.zones().find((z) => z.code === 'makkah')!.isActive).toBeTrue();
    flush();
  }));

  it('checks the form before sending and shows each error under its field', fakeAsync(() => {
    setup();
    const spy = spyOn(api, 'createZone').and.callThrough();
    component.openAdd();
    component.zoneForm.patchValue({ code: 'Bad Code', nameAr: '', nameEn: 'X', lat: '95', lng: '46', radiusKm: '0.2' });
    component.save();
    fixture.detectChanges();
    expect(spy).not.toHaveBeenCalled();
    expect(Object.keys(component.fieldErrors()).sort()).toEqual(['code', 'name', 'point', 'radius']);
    expect(document.querySelector('#rz-code-msg.rz-err')).not.toBeNull();
    flush();
  }));

  it('shows Ride\'s "code taken" under the code field', fakeAsync(() => {
    setup();
    component.openAdd();
    component.zoneForm.patchValue({ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', lat: '24.7', lng: '46.6', radiusKm: '40' });
    component.save();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.fieldErrors().code).toBe('d3.ride.zones.errors.zoneCodeTaken');
    expect(component.drawer()).not.toBeNull();
    flush();
  }));

  it('keeps focus inside the dialog after a failed save, and Esc still closes it (Noor AI review)', fakeAsync(() => {
    setup();
    const zone = component.zones()[0];
    component.openEdit('zone', zone);
    fixture.detectChanges();
    spyOn(api, 'updateZone').and.returnValue(
      timer(10).pipe(switchMap(() => throwError(() => new HttpErrorResponse({ status: 500 }))))
    );
    component.zoneForm.patchValue({ radiusKm: '15' });
    component.save();
    fixture.detectChanges();
    (document.activeElement as HTMLElement | null)?.blur(); // the disabled save button drops focus to <body>
    tick(10);
    fixture.detectChanges();
    tick(1);
    const dialog = el().querySelector('.rz-dialog') as HTMLElement;
    expect(dialog.contains(document.activeElement)).toBeTrue();

    document.body.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(component.drawer()).toBeNull();
    flush();
  }));

  it('counts in the right plural form for each language', fakeAsync(() => {
    setup();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', { d3: { ride: { zones: { pills: { categories: {
      zero: 'لا توجد فئات', one: 'فئة واحدة', two: 'فئتان', few: '{{n}} فئات', many: '{{n}} فئة', other: '{{n}} فئة',
    } } } } } });
    t.setTranslation('en', { d3: { ride: { zones: { pills: { categories: { one: '{{n}} category', other: '{{n}} categories' } } } } } });
    t.use('ar');
    expect([1, 2, 3, 11, 100].map((n) => component.count('pills.categories', n)))
      .toEqual(['فئة واحدة', 'فئتان', '3 فئات', '11 فئة', '100 فئة']);
    t.use('en');
    expect([1, 2].map((n) => component.count('pills.categories', n))).toEqual(['1 category', '2 categories']);
    flush();
  }));

  it('adds a zone in metres, closes the form and selects it', fakeAsync(() => {
    setup();
    const spy = spyOn(api, 'createZone').and.callThrough();
    component.openAdd();
    component.zoneForm.patchValue({ code: 'abha', nameAr: 'أبها', nameEn: 'Abha', lat: '18.2164', lng: '42.5053', radiusKm: '12.5' });
    component.save();
    tick(WAIT);
    fixture.detectChanges();
    expect(spy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ code: 'abha', radiusMeters: 12500, isActive: true }));
    expect(component.drawer()).toBeNull();
    expect(component.zones().some((z) => z.code === 'abha')).toBeTrue();
    // The new zone is picked, so the map shows where it is.
    expect(component.selectedCode()).toBe('abha');
    flush();
  }));

  describe('Arabic digits in the number fields (BUG-5279)', () => {
    it('adds a zone typed in Arabic digits («٢٤٫٧»، «٤٦٫٦»، «٥»), and draws it on the map while typing', fakeAsync(() => {
      setup();
      const spy = spyOn(api, 'createZone').and.callThrough();
      component.openAdd();
      component.zoneForm.patchValue({ code: 'test_z1', nameAr: 'تجربة', nameEn: 'Test', lat: '٢٤٫٧', lng: '٤٦٫٦', radiusKm: '٥' });
      expect(component.draftCircle()).toEqual({ lat: 24.7, lng: 46.6, radiusMeters: 5000 });
      expect(component.rangeValue()).toBe(5);
      component.save();
      expect(component.fieldErrors()).toEqual({});
      tick(WAIT);
      fixture.detectChanges();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
        code: 'test_z1', centerLatitude: 24.7, centerLongitude: 46.6, radiusMeters: 5000,
      }));
      expect(component.drawer()).toBeNull();
      flush();
    }));

    it('reads Persian digits, a pasted direction mark and spaces the same way', fakeAsync(() => {
      setup();
      const spy = spyOn(api, 'createZone').and.callThrough();
      component.openAdd();
      component.zoneForm.patchValue({ code: 'test_z2', nameAr: 'تجربة', nameEn: 'Test', lat: ' ۲۴.۷ ', lng: '\u200f46.6', radiusKm: '١٢٫٥' });
      component.save();
      tick(WAIT);
      expect(spy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ centerLatitude: 24.7, centerLongitude: 46.6, radiusMeters: 12500 }));
      flush();
    }));

    it('adds a category typed in Arabic digits («٤»، «٣»), and the preview and stepper follow them', fakeAsync(() => {
      setup({ tab: 'categories' });
      const spy = spyOn(api, 'createCategory').and.callThrough();
      component.openAdd();
      component.categoryForm.patchValue({ key: 'lux', nameAr: 'فاخر', nameEn: 'Lux', seats: '٤', sortOrder: '٣' });
      expect(component.categoryPreview().seats).toBe(4);
      component.stepSeats(1);
      expect(component.categoryForm.controls.seats.value).toBe('5');
      component.categoryForm.patchValue({ seats: '٤' });
      component.save();
      expect(component.fieldErrors()).toEqual({});
      tick(WAIT);
      fixture.detectChanges();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ key: 'lux', seats: 4, sortOrder: 3 }));
      flush();
    }));

    it('sends Arabic digits as numbers on edit too', fakeAsync(() => {
      setup({ tab: 'categories' });
      const spy = spyOn(api, 'updateCategory').and.callThrough();
      const economy = component.categories().find((c) => c.key === 'economy')!;
      component.openEdit('category', economy);
      component.categoryForm.patchValue({ seats: '٥' });
      component.save();
      tick(WAIT);
      expect(spy).toHaveBeenCalledWith('economy', { seats: 5 });
      flush();
    }));

    it('still turns down a category number that is not plain: "1e2" (was read as 100) and "0x4"', fakeAsync(() => {
      setup({ tab: 'categories' });
      const spy = spyOn(api, 'createCategory');
      component.openAdd();
      component.categoryForm.patchValue({ key: 'lux', nameAr: 'فاخر', nameEn: 'Lux', seats: '0x4', sortOrder: '1e2' });
      component.save();
      expect(spy).not.toHaveBeenCalled();
      expect(Object.keys(component.fieldErrors()).sort()).toEqual(['seats', 'sortOrder']);
      flush();
    }));

    it('still turns down a zone number that is not plain: "24.7abc" and "Infinity", and draws nothing', fakeAsync(() => {
      setup();
      const spy = spyOn(api, 'createZone');
      component.openAdd();
      component.zoneForm.patchValue({ code: 'test_z3', nameAr: 'تجربة', nameEn: 'Test', lat: '24.7abc', lng: '46.6', radiusKm: 'Infinity' });
      expect(component.draftCircle()).toBeNull();
      component.save();
      expect(spy).not.toHaveBeenCalled();
      expect(Object.keys(component.fieldErrors()).sort()).toEqual(['point', 'radius']);
      flush();
    }));

    it('keeps what worked before: negative coordinates, ".5" km and a leading "+"', fakeAsync(() => {
      setup();
      const spy = spyOn(api, 'createZone').and.callThrough();
      component.openAdd();
      component.zoneForm.patchValue({ code: 'cape_town', nameAr: 'كيب تاون', nameEn: 'Cape Town', lat: '-33.9249', lng: '+18.4241', radiusKm: '.5' });
      component.save();
      tick(WAIT);
      expect(spy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ centerLatitude: -33.9249, centerLongitude: 18.4241, radiusMeters: 500 }));
      flush();
    }));
  });

  it('fills the names and code from the place picked on the map, but never over what the admin typed', fakeAsync(() => {
    setup();
    component.openAdd();
    component.onPlaceNamed({ nameAr: 'القاهرة الجديدة', nameEn: 'New Cairo' });
    expect(component.zoneForm.getRawValue()).toEqual(jasmine.objectContaining({ nameAr: 'القاهرة الجديدة', nameEn: 'New Cairo', code: 'new_cairo' }));
    // A new pick replaces the earlier suggestion…
    component.onPlaceNamed({ nameAr: 'المعادي', nameEn: 'Maadi' });
    expect(component.zoneForm.getRawValue()).toEqual(jasmine.objectContaining({ nameAr: 'المعادي', nameEn: 'Maadi', code: 'maadi' }));
    // …but not a name the admin typed.
    component.zoneForm.patchValue({ nameAr: 'منطقتي' });
    component.onPlaceNamed({ nameAr: 'الزمالك', nameEn: 'Zamalek' });
    expect(component.zoneForm.getRawValue()).toEqual(jasmine.objectContaining({ nameAr: 'منطقتي', nameEn: 'Zamalek', code: 'zamalek' }));
    flush();
  }));

  it('does not suggest a code when editing a zone', fakeAsync(() => {
    setup();
    const zone = component.zones()[0];
    component.openEdit('zone', zone);
    component.zoneForm.patchValue({ nameEn: '' });
    component.onPlaceNamed({ nameAr: '', nameEn: 'Jeddah' });
    expect(component.zoneForm.getRawValue().code).toBe(zone.code);
    expect(component.zoneForm.getRawValue().nameEn).toBe('Jeddah');
    flush();
  }));

  it('sends only the changed fields on edit, and keeps save off until something changes', fakeAsync(() => {
    setup({ tab: 'categories' });
    const spy = spyOn(api, 'updateCategory').and.callThrough();
    const economy = component.categories().find((c) => c.key === 'economy')!;
    component.openEdit('category', economy);
    expect(component.canSave()).toBeFalse();
    component.categoryForm.patchValue({ seats: '5' });
    expect(component.canSave()).toBeTrue();
    component.save();
    tick(WAIT);
    expect(spy).toHaveBeenCalledWith('economy', { seats: 5 });
    flush();
  }));

  it('shows the unavailable state when Ride is not enabled', fakeAsync(() => {
    spyOn(RideZonesLocalService.prototype, 'status').and.returnValue(of({ enabled: false }));
    setup();
    expect(component.status()).toBe('unavailable');
    expect(el().querySelector('.rz-blocker')).not.toBeNull();
    expect(el().querySelector('.rz-segmented')).toBeNull();
    flush();
  }));
});
