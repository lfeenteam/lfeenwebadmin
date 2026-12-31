import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { environment } from 'src/environments/environment';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../services/login/login.service';
import { RideSafetyPage, RideTripAccident, RideTripAccidentsPage } from '../interfaces/ride-safety.model';
import { RideSafetyApi, RideSafetyLocalService } from '../services/ride-safety.service';
import { RideSosAlertService } from '../services/ride-sos-alert.service';
import { RideTripAccidentsApi, RideTripAccidentsHttpService, RideTripAccidentsLocalService } from '../services/ride-trip-accidents.service';
import { RideTripsApi, RideTripsLocalService } from '../services/ride-trips.service';
import { toAccidentsPage, toSafetyDetail, toSafetyPage } from '../utils/ride-safety-normalize';
import { RideSafetyDetailComponent } from '../pages/safety/detail/ride-safety-detail.component';
import { RideSafetyComponent } from '../pages/safety/ride-safety.component';
import { RideTripAccidentsComponent } from './ride-trip-accidents.component';

/**
 * TAS-4113: the accident assistant in the admin. A report the captain's phone sent by itself shows
 * «اكتشاف تلقائي» (and "not pressed", never "×1"); the captain saying he is safe is a history line and
 * the report stays open; the accident records (photos and note) show in the report and on the trip.
 * No translations are loaded here, so texts read as their keys.
 */

const WAIT = 300;

const ACCIDENT: RideTripAccident = {
  accidentId: 'acc-1', tripId: 'trip-1', driverUserId: 'd1', driverName: 'خالد', tripStatusAtReport: 'in_progress',
  occurredAtUtc: '2026-12-31T19:40:05Z', reportedAtUtc: '2026-12-31T19:45:00Z', detected: true, latitude: 24.72, longitude: 46.68,
  note: 'اصطدام خفيف', sosIncidentId: 'inc-9', photos: [{ photoId: 'p1', addedAtUtc: null }, { photoId: 'p2', addedAtUtc: null }],
};

function alertsStub() {
  return { soundOn: signal(true), reports: signal(0), setSound: () => {}, reported: () => {}, open: () => {} };
}

describe('TAS-4113 reading the relay', () => {
  it('reads the automatic flag, the crash time and "said safe"; an older relay reads as before', () => {
    const page = toSafetyPage({ items: [
      { incidentId: 'a', pressCount: 0, isAutomatic: true, crashDetectedAtUtc: '2026-12-31T19:40:05Z', reporterSaidSafeAtUtc: '2026-12-31T19:43:00Z' },
      { incidentId: 'b' },
    ] }, { pageNumber: 1, pageSize: 20 });
    const [auto, old] = page.items;
    expect(auto.pressCount).toBe(0);
    expect(auto.isAutomatic).toBeTrue();
    expect(auto.crashDetectedAtUtc).toBe('2026-12-31T19:40:05Z');
    expect(auto.reporterSaidSafeAtUtc).toBe('2026-12-31T19:43:00Z');
    expect(old.pressCount).toBe(1);
    expect(old.isAutomatic).toBeFalse();
    expect(old.crashDetectedAtUtc).toBeNull();
    expect(old.reporterSaidSafeAtUtc).toBeNull();
  });

  it('isAutomatic is true only for a real true (not "true" or 1)', () => {
    const page = toSafetyPage({ items: [{ incidentId: 'a', isAutomatic: 'true' }, { incidentId: 'b', isAutomatic: 1 }] }, { pageNumber: 1, pageSize: 20 });
    expect(page.items.map((i) => i.isAutomatic)).toEqual([false, false]);
  });

  it('a report\'s details carry its accident records; none = empty', () => {
    const d = toSafetyDetail({ incident: { incidentId: 'i1' }, accidents: [{ ...ACCIDENT, photos: [{ photoId: 'p1' }, { nothing: true }] }, { nothing: true }] }, 'i1');
    expect(d.accidents.length).toBe(1);
    expect(d.accidents[0].detected).toBeTrue();
    expect(d.accidents[0].photos.map((p) => p.photoId)).toEqual(['p1']);
    expect(toSafetyDetail({ incident: { incidentId: 'i1' } }, 'i1').accidents).toEqual([]);
  });

  it('reads the trip-accidents list flat or in a data envelope; missing fields are null', () => {
    const raw = { items: [{ accidentId: 'x', tripId: 't' }], totalCount: 1, pageNumber: 1, pageSize: 20, totalPages: 1 };
    for (const answer of [raw, { isSuccess: true, data: raw }]) {
      const page = toAccidentsPage(answer, { pageNumber: 1, pageSize: 20 });
      expect(page.items.length).toBe(1);
      expect(page.items[0]).toEqual(jasmine.objectContaining({ accidentId: 'x', detected: false, note: null, latitude: null, sosIncidentId: null, photos: [] }));
    }
  });
});

describe('TAS-4113 RideTripAccidentsHttpService', () => {
  let http: HttpTestingController;
  let api: RideTripAccidentsHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride/trip-accidents`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideTripAccidentsHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideTripAccidentsHttpService);
  });
  afterEach(() => http.verify());

  it('asks the list by trip and page', () => {
    let page: RideTripAccidentsPage | undefined;
    api.list('trip-1').subscribe((p) => (page = p));
    const req = http.expectOne((r) => r.url === base);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('tripId')).toBe('trip-1');
    expect(req.request.params.get('pageNumber')).toBe('1');
    expect(req.request.params.get('pageSize')).toBe('20');
    req.flush({ items: [ACCIDENT], totalCount: 1 });
    expect(page!.items[0].accidentId).toBe('acc-1');
  });

  it('reads a photo as a file, URL-encoding both ids', () => {
    api.photo('a/1', 'p 1').subscribe();
    const req = http.expectOne(`${base}/a%2F1/photos/p%201`);
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['x']));
  });
});

describe('TAS-4113 RideTripAccidentsLocalService', () => {
  it('lists a trip\'s records; an unknown trip is empty; an unknown photo is 404', fakeAsync(() => {
    const api = new RideTripAccidentsLocalService();
    let page: RideTripAccidentsPage | undefined;
    api.list('21a07b11-3e2f-4a5b-9c8d-1f2e3d4c5b6a').subscribe((p) => (page = p));
    tick(WAIT);
    expect(page!.items.length).toBe(1);
    api.list('no-such-trip').subscribe((p) => (page = p));
    tick(WAIT);
    expect(page!.items).toEqual([]);
    let status = 0;
    api.photo('a91c4d2e-7b3f-4e1a-9c5d-6f7a8b9c0d11', 'nope').subscribe({ error: (e: HttpErrorResponse) => (status = e.status) });
    tick(WAIT);
    expect(status).toBe(404);
  }));
});

describe('TAS-4113 RideTripAccidentsComponent', () => {
  let fixture: ComponentFixture<RideTripAccidentsComponent>;
  let permissions: WritableSignal<string[]>;
  let api: { list: jasmine.Spy; photo: jasmine.Spy };
  let navigate: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(opts: { withApi?: boolean; perms?: string[]; list?: () => Observable<RideTripAccidentsPage>; photo?: (id: string, p: string) => Observable<Blob> } = {}) {
    permissions = signal(opts.perms ?? ['RideSafety.View']);
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    api = {
      list: jasmine.createSpy('list').and.callFake(opts.list ?? (() => of({ items: [ACCIDENT], totalCount: 1, pageNumber: 1, pageSize: 20, totalPages: 1 }))),
      photo: jasmine.createSpy('photo').and.callFake(opts.photo ?? (() => of(new Blob(['img'], { type: 'image/png' })))),
    };
    const providers: unknown[] = [
      { provide: LoginService, useValue: { permissions } },
      { provide: Router, useValue: { navigate } },
      { provide: ActivatedRoute, useValue: {} },
    ];
    if (opts.withApi !== false) providers.push({ provide: RideTripAccidentsApi, useValue: api });
    TestBed.configureTestingModule({
      imports: [RideTripAccidentsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: providers as never[],
    });
    fixture = TestBed.createComponent(RideTripAccidentsComponent);
  }

  it('given records: shows them, reads each photo once, and asks no list', () => {
    setup();
    fixture.componentRef.setInput('accidents', [ACCIDENT]);
    fixture.detectChanges();
    fixture.detectChanges();
    expect(api.list).not.toHaveBeenCalled();
    expect(el().querySelectorAll('.rta-item').length).toBe(1);
    expect(el().textContent).toContain('d3.ride.safety.accidents.detected');
    expect(el().textContent).toContain('اصطدام خفيف');
    expect(api.photo.calls.allArgs()).toEqual([['acc-1', 'p1'], ['acc-1', 'p2']]);
    expect(el().querySelectorAll('.rta-photo img').length).toBe(2);
    fixture.detectChanges();
    expect(api.photo).toHaveBeenCalledTimes(2);
  });

  it('no records = nothing at all', () => {
    setup();
    fixture.componentRef.setInput('accidents', []);
    fixture.detectChanges();
    expect(el().querySelector('.rta')).toBeNull();
  });

  it('a photo the relay can\'t find shows "could not show", the others still show', () => {
    setup({ photo: (_id, p) => (p === 'p2' ? throwError(() => new HttpErrorResponse({ status: 404 })) : of(new Blob(['img']))) });
    fixture.componentRef.setInput('accidents', [ACCIDENT]);
    fixture.detectChanges();
    fixture.detectChanges();
    expect(el().querySelectorAll('.rta-photo img').length).toBe(1);
    expect(el().querySelector('.rta-photo.is-failed')?.textContent).toContain('d3.ride.safety.accidents.photoFailed');
  });

  it('by trip: asks trip-accidents with RideSafety.View', () => {
    setup();
    fixture.componentRef.setInput('tripId', 'trip-1');
    fixture.detectChanges();
    fixture.detectChanges();
    expect(api.list).toHaveBeenCalledOnceWith('trip-1');
    expect(el().querySelectorAll('.rta-item').length).toBe(1);
  });

  it('by trip without RideSafety.View: asks nothing and shows nothing', () => {
    setup({ perms: ['RideTrips.View'] });
    fixture.componentRef.setInput('tripId', 'trip-1');
    fixture.detectChanges();
    expect(api.list).not.toHaveBeenCalled();
    expect(el().querySelector('.rta')).toBeNull();
  });

  it('by trip without the API provided (any other page): asks nothing and shows nothing', () => {
    setup({ withApi: false });
    fixture.componentRef.setInput('tripId', 'trip-1');
    fixture.detectChanges();
    expect(el().querySelector('.rta')).toBeNull();
  });

  it('a 403 from the relay hides the card; another error shows a retry', () => {
    setup({ list: () => throwError(() => new HttpErrorResponse({ status: 403 })) });
    fixture.componentRef.setInput('tripId', 'trip-1');
    fixture.detectChanges();
    expect(el().querySelector('.rta')).toBeNull();

    TestBed.resetTestingModule();
    let calls = 0;
    setup({ list: () => (++calls === 1 ? throwError(() => new HttpErrorResponse({ status: 500 })) : of({ items: [ACCIDENT], totalCount: 1, pageNumber: 1, pageSize: 20, totalPages: 1 })) });
    fixture.componentRef.setInput('tripId', 'trip-1');
    fixture.detectChanges();
    expect(el().querySelector('.rta-error')?.textContent).toContain('d3.ride.safety.accidents.error');
    el().querySelector<HTMLButtonElement>('.rta-error button')!.click();
    fixture.detectChanges();
    expect(el().querySelector('.rta-error')).toBeNull();
    expect(el().querySelectorAll('.rta-item').length).toBe(1);
  });

  it('links the captain\'s SOS report, except inside that same report', () => {
    setup();
    fixture.componentRef.setInput('accidents', [ACCIDENT]);
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rta-report')!.click();
    expect(navigate).toHaveBeenCalledWith(['../../sos', 'inc-9'], jasmine.anything());

    fixture.componentRef.setInput('currentIncidentId', 'inc-9');
    fixture.detectChanges();
    expect(el().querySelector('.rta-report')).toBeNull();
  });

  it('a record with no note, no place and no photos says so', () => {
    setup();
    fixture.componentRef.setInput('accidents', [{ ...ACCIDENT, note: null, latitude: null, longitude: null, photos: [], sosIncidentId: null, detected: false }]);
    fixture.detectChanges();
    const text = el().textContent!;
    for (const key of ['accidents.manual', 'accidents.noNote', 'accidents.noLocation', 'accidents.noPhotos', 'accidents.noSos']) expect(text).toContain(`d3.ride.safety.${key}`);
    expect(el().querySelector('.rta-report')).toBeNull();
  });

  it('opens a photo, moves between photos, closes on Escape; the photos are released when the page closes', () => {
    setup();
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    fixture.componentRef.setInput('accidents', [ACCIDENT]);
    fixture.detectChanges();
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rta-photo')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.viewer()?.index).toBe(0);
    expect(document.querySelector('.rta-viewer')).not.toBeNull();
    fixture.componentInstance.step(1);
    expect(fixture.componentInstance.viewer()?.index).toBe(1);
    fixture.componentInstance.step(1);
    expect(fixture.componentInstance.viewer()?.index).toBe(0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.viewer()).toBeNull();
    fixture.destroy();
    expect(revoke).toHaveBeenCalledTimes(2);
  });
});

describe('TAS-4113 the SOS list', () => {
  let fixture: ComponentFixture<RideSafetyComponent>;
  const el = (): HTMLElement => fixture.nativeElement;

  it('an automatic report shows «اكتشاف تلقائي» and "not pressed", never ×1; the others are unchanged', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [RideSafetyComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSafetyApi, useValue: new RideSafetyLocalService() },
        { provide: RideSosAlertService, useValue: alertsStub() },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject({}) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: LoginService, useValue: { permissions: signal(['RideSafety.View']) } },
      ],
    });
    fixture = TestBed.createComponent(RideSafetyComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();

    const rows = Array.from(el().querySelectorAll('tbody tr'));
    const auto = rows.filter((r) => r.querySelector('.rs-auto'));
    expect(auto.length).toBe(1);
    expect(auto[0].textContent).toContain('d3.ride.safety.automatic');
    expect(auto[0].querySelector('.rs-no-press')).not.toBeNull();
    expect(auto[0].querySelector('.rs-presses')).toBeNull();
    expect(auto[0].textContent).not.toContain('×');
    for (const r of rows.filter((x) => x !== auto[0])) {
      expect(r.querySelector('.rs-presses')).not.toBeNull();
      expect(r.querySelector('.rs-no-press')).toBeNull();
    }
    discardPeriodicTasks();
  }));
});

describe('TAS-4113 one SOS report', () => {
  let fixture: ComponentFixture<RideSafetyDetailComponent>;
  let component: RideSafetyDetailComponent;
  let api: RideSafetyLocalService;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(pick: (page: RideSafetyPage) => string) {
    api = new RideSafetyLocalService();
    let page: RideSafetyPage | undefined;
    api.list({ status: 'all', pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    const id = pick(page!);
    TestBed.configureTestingModule({
      imports: [RideSafetyDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSafetyApi, useValue: api },
        { provide: RideTripsApi, useValue: new RideTripsLocalService() },
        { provide: RideTripAccidentsApi, useValue: new RideTripAccidentsLocalService() },
        { provide: RideSosAlertService, useValue: alertsStub() },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ incidentId: id })) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: LoginService, useValue: { permissions: signal(['RideSafety.View', 'RideSafety.Manage']) } },
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });
    fixture = TestBed.createComponent(RideSafetyDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('an automatic report: the badge, the note, "not pressed", the crash and "said safe" times, the accident record', fakeAsync(() => {
    setup((p) => p.items.find((i) => i.isAutomatic)!.incidentId);
    expect(el().querySelector('.rsd-auto')?.textContent).toContain('d3.ride.safety.automatic');
    expect(el().querySelector('.rsd-auto-note')?.textContent).toContain('d3.ride.safety.detail.automatic.title');
    const meta = el().querySelector('.rsd-meta')!.textContent!;
    expect(meta).toContain('d3.ride.safety.detail.noPress');
    expect(meta).not.toContain('d3.ride.safety.detail.presses');
    const facts = el().querySelector('.rsd-kv')!.textContent!;
    expect(facts).toContain('d3.ride.safety.detail.sentBy');
    expect(facts).toContain('d3.ride.safety.detail.crashDetectedAt');
    expect(facts).toContain('d3.ride.safety.detail.saidSafeAt');
    expect(facts).not.toContain('d3.ride.safety.detail.lastPress');
    expect(el().querySelector('app-ride-trip-accidents .rta-item')).not.toBeNull();
    // The record links this same report: no link to itself.
    expect(el().querySelector('app-ride-trip-accidents .rta-report')).toBeNull();
    tick(WAIT); // photos
    discardPeriodicTasks();
  }));

  /** The event titles as in src/assets/i18n/ar.json (a missing title falls back to the kind's words). */
  function useEventTitles() {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', { d3: { ride: { safety: { detail: { event: {
      reported: 'أرسل {{actor}} البلاغ', reported_auto: 'أُرسل البلاغ تلقائيًا من هاتف الكابتن',
      reporter_safe: 'أكّد المبلِّغ أنه بأمان', reporter_safe_driver: 'قال الكابتن إنه بأمان',
    } } } } } });
    translate.use('ar');
  }

  it('its history: the phone sent it, the captain said he is safe and the report is still open', fakeAsync(() => {
    setup((p) => p.items.find((i) => i.isAutomatic)!.incidentId);
    useEventTitles();
    const d = component.detail()!;
    component.detail.set({ ...d });
    const views = component.timeline();
    const reported = views[d.events.findIndex((e) => e.kind === 'reported')];
    const safe = views[d.events.findIndex((e) => e.kind === 'reporter_safe')];
    expect(reported.title).toBe('أُرسل البلاغ تلقائيًا من هاتف الكابتن');
    expect(safe.title).toBe('قال الكابتن إنه بأمان');
    expect(safe.detail).toBe('d3.ride.safety.detail.stillOpen');
    expect(component.incident()?.statusKey).not.toBe('resolved');
    tick(WAIT);
    discardPeriodicTasks();
  }));

  it('a reopen for a new crash reads as a sentence; a reopen for a reason still shows the reason', fakeAsync(() => {
    setup((p) => p.items.find((i) => i.isAutomatic)!.incidentId);
    const d = component.detail()!;
    component.detail.set({ ...d, events: [
      { kind: 'reopened', actor: 'system', note: 'crash_detected', occurredAtUtc: '2026-12-31T19:52:00Z' },
      { kind: 'reopened', actor: 'driver', note: 'vehicle_breakdown', occurredAtUtc: '2026-12-31T19:53:00Z' },
    ] });
    fixture.detectChanges();
    const [crash, reason] = component.timeline();
    expect(crash.detail).toBe('d3.ride.safety.detail.reopenedByCrash');
    expect(reason.detail).toBe('vehicle_breakdown');
    expect(el().querySelector('.rsd-timeline')!.textContent).not.toContain('crash_detected');
    tick(WAIT);
    discardPeriodicTasks();
  }));

  it('a pressed report is unchanged: no badge, the press count, no accident card', fakeAsync(() => {
    setup((p) => p.items.find((i) => !i.isAutomatic && i.statusKey === 'open')!.incidentId);
    expect(el().querySelector('.rsd-auto')).toBeNull();
    expect(el().querySelector('.rsd-auto-note')).toBeNull();
    expect(el().querySelector('.rsd-meta')!.textContent).toContain('d3.ride.safety.detail.presses');
    expect(el().querySelector('.rsd-kv')!.textContent).toContain('d3.ride.safety.detail.lastPress');
    expect(el().querySelector('app-ride-trip-accidents')).toBeNull();
    // A rider saying they are safe keeps the old sentence; a pressed report keeps "The rider sent the report".
    useEventTitles();
    const d = component.detail()!;
    component.detail.set({ ...d, events: [
      { kind: 'reported', actor: 'rider', note: null, occurredAtUtc: '2026-12-31T19:50:00Z' },
      { kind: 'reporter_safe', actor: 'rider', note: null, occurredAtUtc: '2026-12-31T19:52:00Z' },
    ] });
    const [reported, safe] = component.timeline();
    expect(reported.title).not.toBe('أُرسل البلاغ تلقائيًا من هاتف الكابتن');
    expect(safe.title).toBe('أكّد المبلِّغ أنه بأمان');
    discardPeriodicTasks();
  }));
});
