import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { NavItem, withRideDriverTerms } from '../../../../services/sidebar.service';
import {
  RideDriverTermsAcceptancesPage, RideDriverTermsBody, RideDriverTermsDetail, RideDriverTermsSummary,
} from '../../interfaces/ride-driver-terms.model';
import { RideDriverTermsApi, RideDriverTermsHttpService } from '../../services/ride-driver-terms.service';
import { parseRideDriverTermsError } from '../../utils/ride-driver-terms-errors';
import {
  toDriverTermsAcceptancesPage, toDriverTermsDetail, toDriverTermsList,
} from '../../utils/ride-driver-terms-normalize';
import { RideDriverTermsAcceptancesComponent, readTermsPage } from './acceptances/ride-driver-terms-acceptances.component';
import { RideDriverTermsEditorComponent } from './editor/ride-driver-terms-editor.component';
import {
  checkDriverTermsBody, currentTermsVersion, draftTermsVersion, readTermsVersion, sameDriverTermsBody, termsBaseUrl,
  termsPercent, termsState, termsTitle,
} from './ride-driver-terms-format';
import { RideDriverTermsComponent } from './ride-driver-terms.component';

const DRIVER = 'b2755b0b-2972-4b09-93cd-07547ddddfa9';
const BASE = '/ar/d3/ride/captain-terms';

function summary(version: number, over: Partial<RideDriverTermsSummary> = {}): RideDriverTermsSummary {
  return {
    version, titleAr: `شروط ${version}`, titleEn: `Terms ${version}`, isPublished: true,
    publishedAtUtc: '2026-12-20T10:00:00Z', acceptedCount: 10 * version, ...over,
  };
}

function detail(version: number, over: Partial<RideDriverTermsDetail> = {}): RideDriverTermsDetail {
  return {
    ...summary(version), bodyAr: `نص ${version}`, bodyEn: `Text ${version}`, createdBy: 'Admin', createdAtUtc: '2026-12-18T09:00:00Z', ...over,
  };
}

const VERSIONS = (): RideDriverTermsSummary[] => [
  summary(3, { isPublished: false, publishedAtUtc: null, acceptedCount: 0 }),
  summary(2, { acceptedCount: 42 }),
  summary(1, { acceptedCount: 47 }),
];

const PAGE = (over: Partial<RideDriverTermsAcceptancesPage> = {}): RideDriverTermsAcceptancesPage => ({
  items: [], totalCount: 42, pageNumber: 1, pageSize: 1, totalPages: 42, approvedDriversCount: 50, notAcceptedCount: 8, ...over,
});

const http409 = (errorCode: string, message = 'رسالة الخادم') => new HttpErrorResponse({ status: 409, error: { errorCode, message } });

/** A fake API whose answers each test may change. */
function fakeApi() {
  return {
    list: jasmine.createSpy('list').and.callFake((): Observable<RideDriverTermsSummary[]> => of(VERSIONS())),
    get: jasmine.createSpy('get').and.callFake((v: number): Observable<RideDriverTermsDetail | null> =>
      of(v === 3 ? detail(3, { isPublished: false, publishedAtUtc: null, acceptedCount: 0 }) : v > 3 ? null : detail(v))),
    create: jasmine.createSpy('create').and.callFake((b: RideDriverTermsBody) => of(detail(4, { ...b, isPublished: false, publishedAtUtc: null }))),
    update: jasmine.createSpy('update').and.callFake((v: number, b: RideDriverTermsBody) => of(detail(v, { ...b, isPublished: false, publishedAtUtc: null }))),
    publish: jasmine.createSpy('publish').and.callFake((v: number) => of(detail(v))),
    acceptances: jasmine.createSpy('acceptances').and.callFake(() => of(PAGE())),
  };
}

function baseProviders(api: ReturnType<typeof fakeApi>, permissions: string[], url = BASE) {
  const router = {
    url,
    navigateByUrl: jasmine.createSpy('navigateByUrl').and.returnValue(Promise.resolve(true)),
    navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)),
  };
  const toastr = { success: jasmine.createSpy('success'), error: jasmine.createSpy('error') };
  return {
    router,
    toastr,
    providers: [
      { provide: RideDriverTermsApi, useValue: api },
      { provide: LoginService, useValue: { permissions: signal(permissions) } },
      { provide: Router, useValue: router },
      { provide: ToastrService, useValue: toastr },
    ],
  };
}

function route(params: Record<string, string>, query: Record<string, string> = {}) {
  const p = convertToParamMap(params);
  const q = convertToParamMap(query);
  return { snapshot: { paramMap: p, queryParamMap: q }, paramMap: new BehaviorSubject(p), queryParamMap: new BehaviorSubject(q) };
}

const READ = ['RideDrivers.View'];
const WRITE = ['RideDrivers.View', 'RideDrivers.Review'];

// ── Reading the relay ─────────────────────────────────────────────────────────

describe('Captain terms: reading the relay (TAS-3736)', () => {
  it('reads the versions newest first, dropping rows without a version', () => {
    const list = toDriverTermsList([summary(1), { titleAr: 'x' }, summary(3, { isPublished: false }), summary(2)]);
    expect(list.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(list[0].isPublished).toBeFalse();
    expect(toDriverTermsList({ data: [summary(5)] })[0].version).toBe(5);
    expect(toDriverTermsList(null)).toEqual([]);
  });

  it('reads one version (also wrapped in data), keeping the body as written', () => {
    const d = toDriverTermsDetail({ data: { ...detail(2), bodyAr: ' أولًا\n\nثانيًا ' } })!;
    expect(d.version).toBe(2);
    expect(d.bodyAr).toBe(' أولًا\n\nثانيًا ');
    expect(d.createdBy).toBe('Admin');
    expect(toDriverTermsDetail({ titleAr: 'x' })).toBeNull();
  });

  it('reads the acceptances page with its counts; a missing name stays null', () => {
    const p = toDriverTermsAcceptancesPage({
      items: [{ driverId: DRIVER, driverName: null, acceptedAtUtc: '2026-12-20T11:30:00Z', platform: 'IOS', appVersion: '1.4.2', ipAddress: '203.0.113.5' }, {}],
      totalCount: 41, pageNumber: 2, pageSize: 20, approvedDriversCount: 50, notAcceptedCount: '8',
    }, { pageNumber: 1, pageSize: 20 });
    expect(p.items.length).toBe(1);
    expect(p.items[0].driverName).toBeNull();
    expect(p.items[0].platform).toBe('ios');
    expect(p.totalPages).toBe(3);
    expect(p.notAcceptedCount).toBe(8);
    expect(p.approvedDriversCount).toBe(50);
  });

  it('errors: each code has its place, and only a known code shows the API words', () => {
    const e = (status: number, errorCode?: string, message = 'نص الخادم') => parseRideDriverTermsError(new HttpErrorResponse({ status, error: { errorCode, message } }));
    expect(e(400, 'DRIVER_TERMS_TITLE_REQUIRED').target).toBe('title');
    expect(e(400, 'DRIVER_TERMS_BODY_TOO_LONG').target).toBe('body');
    expect(e(409, 'DRIVER_TERMS_ALREADY_PUBLISHED').target).toBe('published');
    expect(e(409, 'DRIVER_TERMS_ALREADY_PUBLISHED').apiMessage).toBe('نص الخادم');
    expect(e(409, 'DRIVER_TERMS_VERSION_OUTDATED').target).toBe('outdated');
    expect(e(409, 'DRIVER_TERMS_VERSION_CONFLICT').target).toBe('conflict');
    expect(e(404, 'DRIVER_TERMS_VERSION_NOT_FOUND').target).toBe('notFound');
    expect(e(404, 'RIDE_ADMIN_NOT_CONFIGURED').target).toBe('unavailable');
    expect(e(409, 'SOMETHING_NEW').target).toBe('conflict');
    expect(e(409, 'SOMETHING_NEW').apiMessage).toBeNull();
    expect(e(403).target).toBe('forbidden');
    expect(e(500).target).toBe('general');
    expect(parseRideDriverTermsError(new HttpErrorResponse({ status: 0 })).target).toBe('network');
  });
});

describe('Captain terms: rules checked on the page (TAS-3736)', () => {
  const full: RideDriverTermsBody = { titleAr: 'ع', titleEn: 'T', bodyAr: 'ن', bodyEn: 'B' };

  it('all four fields are required; title ≤ 200 and body ≤ 50,000 after trimming', () => {
    expect(checkDriverTermsBody(full)).toEqual({});
    expect(checkDriverTermsBody({ ...full, titleAr: '   ', bodyEn: '' })).toEqual({ titleAr: 'titleRequired', bodyEn: 'bodyRequired' });
    expect(checkDriverTermsBody({ ...full, titleEn: 'x'.repeat(200) })).toEqual({});
    expect(checkDriverTermsBody({ ...full, titleEn: 'x'.repeat(201) })).toEqual({ titleEn: 'titleTooLong' });
    expect(checkDriverTermsBody({ ...full, bodyAr: ` ${'x'.repeat(50_000)} ` })).toEqual({});
    expect(checkDriverTermsBody({ ...full, bodyAr: 'x'.repeat(50_001) })).toEqual({ bodyAr: 'bodyTooLong' });
  });

  it('unsaved compares trimmed text', () => {
    expect(sameDriverTermsBody(full, { ...full, titleAr: ' ع ' })).toBeTrue();
    expect(sameDriverTermsBody(full, { ...full, bodyEn: 'C' })).toBeFalse();
  });

  it('the version in force is the newest published one; the draft is the newest unpublished', () => {
    expect(currentTermsVersion(VERSIONS())).toBe(2);
    expect(currentTermsVersion([])).toBe(0);
    expect(draftTermsVersion(VERSIONS())!.version).toBe(3);
    expect(draftTermsVersion([summary(1)])).toBeNull();
    expect(termsState(summary(2), 2)).toBe('current');
    expect(termsState(summary(1), 2)).toBe('previous');
    expect(termsState(summary(3, { isPublished: false }), 2)).toBe('draft');
  });

  it('addresses and numbers from the URL', () => {
    expect(termsBaseUrl('/ar/d3/ride/captain-terms/3/acceptances?page=2')).toBe(BASE);
    expect(termsBaseUrl('/en/d3/ride/captain-terms')).toBe('/en/d3/ride/captain-terms');
    expect(readTermsVersion('3')).toBe(3);
    expect(readTermsVersion('0')).toBeNull();
    expect(readTermsVersion('3a')).toBeNull();
    expect(readTermsVersion(null)).toBeNull();
    expect(readTermsPage('2')).toBe(2);
    expect(readTermsPage('-1')).toBe(1);
    expect(readTermsPage(null)).toBe(1);
    expect(termsPercent(42, 50)).toBe(84);
    expect(termsPercent(5, 0)).toBe(0);
  });
});

describe('RideDriverTermsHttpService (TAS-3736)', () => {
  let svc: RideDriverTermsHttpService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), RideDriverTermsHttpService] });
    svc = TestBed.inject(RideDriverTermsHttpService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('calls the admin relay on each route with the right method and body', () => {
    const body: RideDriverTermsBody = { titleAr: 'ع', titleEn: 'T', bodyAr: 'ن', bodyEn: 'B' };
    svc.list().subscribe();
    svc.get(2).subscribe();
    svc.create(body).subscribe();
    svc.update(3, body).subscribe();
    svc.publish(3).subscribe();
    svc.acceptances(2, 3, 20).subscribe();

    const list = http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/api/admin/ride/driver-terms'));
    list.flush([]);
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/api/admin/ride/driver-terms/2')).flush(detail(2));
    const create = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/admin/ride/driver-terms'));
    expect(create.request.body).toEqual(body);
    create.flush(detail(4));
    const update = http.expectOne((r) => r.method === 'PUT' && r.url.endsWith('/api/admin/ride/driver-terms/3'));
    expect(update.request.body).toEqual(body);
    update.flush(detail(3));
    // The relay adds confirm: true itself; the page only calls after its own confirmation.
    const publish = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/admin/ride/driver-terms/3/publish'));
    expect(publish.request.body).toEqual({});
    publish.flush(detail(3));
    const acc = http.expectOne((r) => r.url.endsWith('/api/admin/ride/driver-terms/2/acceptances'));
    expect(acc.request.params.get('pageNumber')).toBe('3');
    expect(acc.request.params.get('pageSize')).toBe('20');
    acc.flush(PAGE());
  });
});

// ── The versions page ─────────────────────────────────────────────────────────

describe('RideDriverTermsComponent: the versions (TAS-3736)', () => {
  let fixture: ComponentFixture<RideDriverTermsComponent>;
  let api: ReturnType<typeof fakeApi>;
  let ctx: ReturnType<typeof baseProviders>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(permissions: string[], tweak?: (a: ReturnType<typeof fakeApi>) => void) {
    api = fakeApi();
    tweak?.(api);
    ctx = baseProviders(api, permissions);
    TestBed.configureTestingModule({
      imports: [RideDriverTermsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: ctx.providers,
    });
    fixture = TestBed.createComponent(RideDriverTermsComponent);
    fixture.detectChanges();
  }

  it('lists every version with its state; counts come from the version in force', () => {
    setup(WRITE);
    const rows = el().querySelectorAll('tbody tr');
    expect(rows.length).toBe(3);
    expect(rows[0].querySelector('.rdt-state')!.textContent).toContain('d3.ride.driverTerms.state.draft');
    expect(rows[1].querySelector('.rdt-v')!.classList).toContain('is-current');
    expect(rows[2].querySelector('.rdt-state')!.textContent).toContain('d3.ride.driverTerms.state.previous');
    expect(api.acceptances).toHaveBeenCalledWith(2, 1, 1);
    expect(el().querySelector('.rdt-kpi-pending')!.classList).toContain('is-warn');
    expect(el().querySelector('.rdt-kpi-pending .rs-kpi-value')!.textContent).toContain('8');
  });

  it('a reviewer edits and publishes the draft only; published rows open their acceptances', () => {
    setup(WRITE);
    const rows = el().querySelectorAll('tbody tr');
    expect(rows[0].querySelector('.rdt-edit-btn')).not.toBeNull();
    expect(rows[0].querySelector('.rdt-publish-btn')).not.toBeNull();
    expect(rows[1].querySelector('.rdt-edit-btn')).toBeNull();
    expect(rows[1].querySelector('.rdt-publish-btn')).toBeNull();
    rows[1].querySelector<HTMLButtonElement>('.rdt-acc-btn')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/2/acceptances`);
    (rows[2] as HTMLElement).click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/1`);
  });

  it('one draft at a time: the head button continues the draft instead of a new one', () => {
    setup(WRITE);
    el().querySelector<HTMLButtonElement>('.rdt-new')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/3`);
  });

  it('without a draft the head button writes a new one', () => {
    setup(WRITE, (a) => a.list.and.returnValue(of([summary(2), summary(1)])));
    el().querySelector<HTMLButtonElement>('.rdt-new')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/new`);
  });

  it('view only: no new / edit / publish anywhere', () => {
    setup(READ);
    expect(el().querySelector('.rdt-new')).toBeNull();
    expect(el().querySelector('.rdt-edit-btn')).toBeNull();
    expect(el().querySelector('.rdt-publish-btn')).toBeNull();
    expect(el().querySelectorAll('tbody tr').length).toBe(3);
  });

  it('publishing asks first: nothing is sent until the admin ticks and confirms', fakeAsync(() => {
    setup(WRITE);
    el().querySelector<HTMLButtonElement>('tbody tr .rdt-publish-btn')!.click();
    fixture.detectChanges();
    flush();
    const go = (): HTMLButtonElement => el().querySelector<HTMLButtonElement>('.rdt-publish-go')!;
    expect(go()).not.toBeNull();
    expect(go().disabled).toBeTrue();
    expect(el().querySelector('.rdt-publish')!.textContent).toContain('d3.ride.driverTerms.publish.replaces');
    go().click();
    expect(api.publish).not.toHaveBeenCalled();

    const ack = el().querySelector<HTMLInputElement>('.rdt-ack input')!;
    ack.checked = true;
    ack.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(go().disabled).toBeFalse();
    go().click();
    fixture.detectChanges();
    expect(api.publish).toHaveBeenCalledWith(3);
    expect(ctx.toastr.success).toHaveBeenCalled();
    expect(el().querySelector('.rdt-publish')).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(2);
  }));

  it('a refused publish (a newer version is out) stays in the dialog with the API words', fakeAsync(() => {
    setup(WRITE, (a) => a.publish.and.returnValue(throwError(() => http409('DRIVER_TERMS_VERSION_OUTDATED', 'نُشرت نسخة أحدث.'))));
    el().querySelector<HTMLButtonElement>('tbody tr .rdt-publish-btn')!.click();
    fixture.detectChanges();
    flush();
    const ack = el().querySelector<HTMLInputElement>('.rdt-ack input')!;
    ack.checked = true;
    ack.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rdt-publish-go')!.click();
    fixture.detectChanges();
    expect(el().querySelector('.rdt-publish .rd-alert')!.textContent).toContain('نُشرت نسخة أحدث.');
    expect(ctx.toastr.success).not.toHaveBeenCalled();
  }));

  it('no version yet: an empty state that offers the first draft to a reviewer only', () => {
    setup(WRITE, (a) => a.list.and.returnValue(of([])));
    expect(el().querySelector('.rdt-empty')).not.toBeNull();
    expect(el().querySelector('.rdt-empty .rdt-new')).not.toBeNull();
    expect(api.acceptances).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    setup(READ, (a) => a.list.and.returnValue(of([])));
    expect(el().querySelector('.rdt-empty .rdt-new')).toBeNull();
  });

  it('Ride off and no permission block the page', () => {
    setup(WRITE, (a) => a.list.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } }))));
    expect(el().querySelector('.rd-blocker [data-tone="unavailable"]')).not.toBeNull();
    expect(el().querySelector('.rd-blocker button')).not.toBeNull();
    TestBed.resetTestingModule();
    setup(READ, (a) => a.list.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(el().querySelector('.rd-blocker [data-tone="forbidden"]')).not.toBeNull();
    expect(el().querySelector('.rd-blocker button')).toBeNull();
  });
});

// ── One version ───────────────────────────────────────────────────────────────

describe('RideDriverTermsEditorComponent: one version (TAS-3736)', () => {
  let fixture: ComponentFixture<RideDriverTermsEditorComponent>;
  let api: ReturnType<typeof fakeApi>;
  let ctx: ReturnType<typeof baseProviders>;
  const el = (): HTMLElement => fixture.nativeElement;
  const type = (sel: string, value: string) => {
    const input = el().querySelector<HTMLInputElement | HTMLTextAreaElement>(sel)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  /** Opens the other-language field under each field (the button inside it). */
  const openOther = () => {
    el().querySelectorAll<HTMLButtonElement>('.rrt-lang-toggle:not(.is-on)').forEach((b) => b.click());
    fixture.detectChanges();
  };

  function setup(params: Record<string, string>, permissions = WRITE, query: Record<string, string> = {}, tweak?: (a: ReturnType<typeof fakeApi>) => void, uiLang?: 'ar' | 'en') {
    api = fakeApi();
    tweak?.(api);
    ctx = baseProviders(api, permissions, `${BASE}/${params['version'] ?? 'new'}`);
    TestBed.configureTestingModule({
      imports: [RideDriverTermsEditorComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [...ctx.providers, { provide: ActivatedRoute, useValue: route(params, query) }],
    });
    if (uiLang) TestBed.inject(TranslateService).use(uiLang);
    fixture = TestBed.createComponent(RideDriverTermsEditorComponent);
    fixture.detectChanges();
  }

  // BUG-5095: the header shows the title in the page's language, whatever editing tab is open.
  it('the header title follows the page language: English on /en, Arabic on /ar, isolated in <bdi>', () => {
    setup({ version: '2' }, WRITE, {}, undefined, 'en');
    const sub = () => el().querySelector('.rs-sub bdi.rdt-title-text')!.textContent!.trim();
    expect(sub()).toBe('Terms 2');
    openOther();
    expect(sub()).toBe('Terms 2');
    TestBed.resetTestingModule();
    setup({ version: '2' }, WRITE, {}, undefined, 'ar');
    expect(sub()).toBe('شروط 2');
  });

  it('on /en a version with no English title shows the Arabic one', () => {
    setup({ version: '2' }, WRITE, {}, (a) => a.get.and.returnValue(of(detail(2, { titleEn: '' }))), 'en');
    expect(el().querySelector('.rs-sub bdi.rdt-title-text')!.textContent!.trim()).toBe('شروط 2');
  });

  it('a published version is read only, with its acceptances and "new version from this text"', () => {
    setup({ version: '2' }, WRITE, {}, (a) => a.list.and.returnValue(of([summary(2), summary(1)])));
    expect(el().querySelector('.rdt-locked')).not.toBeNull();
    expect(el().querySelector<HTMLInputElement>('#rdt-titleAr')!.readOnly).toBeTrue();
    expect(el().querySelector<HTMLTextAreaElement>('#rdt-bodyAr')!.readOnly).toBeTrue();
    expect(el().querySelector('.rdt-save')).toBeNull();
    expect(el().querySelector('.rdt-ready')).toBeNull();
    expect(el().querySelector('.rdt-ring')).not.toBeNull();
    el().querySelector<HTMLButtonElement>('.rdt-copy-btn')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/new?from=2`);
  });

  it('a published version offers to continue the existing draft instead of a second one', () => {
    setup({ version: '2' });
    expect(el().querySelector('.rdt-copy-btn')).toBeNull();
    expect(el().querySelector('.rs-head-actions')!.textContent).toContain('d3.ride.driverTerms.continueDraft');
  });

  it('a new draft is checked on the page first: nothing is sent, the language with the problem is marked', () => {
    setup({}, WRITE, {}, (a) => a.list.and.returnValue(of([summary(2)])));
    type('#rdt-titleAr', 'شروط الخدمة');
    type('#rdt-bodyAr', 'النص');
    el().querySelector<HTMLButtonElement>('.rdt-save')!.click();
    fixture.detectChanges();
    expect(api.create).not.toHaveBeenCalled();
    // The Arabic side is fine, so the English fields open under it with their errors.
    expect(el().querySelectorAll('.rrt-lang-toggle.is-on').length).toBe(2);
    expect(el().querySelector('#rdt-titleEn')!.classList).toContain('is-bad');
    expect(el().querySelector('#rdt-bodyEn')!.classList).toContain('is-bad');
    expect(el().querySelector('#rdt-titleEn')!.closest('.rd-field')!.querySelector('.rd-err')!.textContent).toContain('d3.ride.driverTerms.errors.titleRequired');
  });

  it('a too-long title is refused before the request', () => {
    setup({}, WRITE, {}, (a) => a.list.and.returnValue(of([summary(2)])));
    type('#rdt-titleAr', 'ع'.repeat(201));
    type('#rdt-bodyAr', 'ن');
    openOther();
    type('#rdt-titleEn', 'T');
    type('#rdt-bodyEn', 'B');
    el().querySelector<HTMLButtonElement>('.rdt-save')!.click();
    fixture.detectChanges();
    expect(api.create).not.toHaveBeenCalled();
    expect(el().querySelector('#rdt-titleAr')!.classList).toContain('is-bad');
  });

  it('a valid new draft is sent trimmed, then opens on its own number', () => {
    setup({}, WRITE, {}, (a) => a.list.and.returnValue(of([summary(2)])));
    type('#rdt-titleAr', '  شروط الخدمة ');
    type('#rdt-bodyAr', 'أولًا\nثانيًا');
    openOther();
    type('#rdt-titleEn', 'Terms');
    type('#rdt-bodyEn', 'First');
    el().querySelector<HTMLButtonElement>('.rdt-save')!.click();
    expect(api.create).toHaveBeenCalledWith({ titleAr: 'شروط الخدمة', titleEn: 'Terms', bodyAr: 'أولًا\nثانيًا', bodyEn: 'First' });
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/4`, { replaceUrl: true });
    expect(ctx.toastr.success).toHaveBeenCalled();
  });

  it('?from= starts the new draft from that version\'s text (nothing saved yet)', () => {
    setup({}, WRITE, { from: '2' }, (a) => a.list.and.returnValue(of([summary(2)])));
    expect(api.get).toHaveBeenCalledWith(2);
    expect(el().querySelector<HTMLInputElement>('#rdt-titleAr')!.value).toBe('شروط 2');
    expect(el().querySelector<HTMLInputElement>('#rdt-titleAr')!.readOnly).toBeFalse();
    expect(el().querySelector<HTMLButtonElement>('.rdt-save')!.disabled).toBeFalse();
  });

  it('/new while a draft exists sends the admin to that draft (one draft at a time)', () => {
    setup({});
    expect(el().querySelector('.rdt-one-draft')).not.toBeNull();
    expect(el().querySelector('#rdt-titleAr')).toBeNull();
  });

  it('a draft publishes only when all four are filled and saved', fakeAsync(() => {
    setup({ version: '3' });
    const publish = (): HTMLButtonElement => el().querySelector<HTMLButtonElement>('.rdt-ready .rdt-publish-btn')!;
    expect(publish().disabled).toBeFalse();
    type('#rdt-bodyAr', 'نص معدّل');
    expect(publish().disabled).toBeTrue();
    expect(el().querySelector('.rdt-save-state')!.classList).toContain('is-dirty');
    el().querySelector<HTMLButtonElement>('.rdt-save')!.click();
    fixture.detectChanges();
    expect(api.update).toHaveBeenCalledWith(3, jasmine.objectContaining({ bodyAr: 'نص معدّل' }));
    expect(publish().disabled).toBeFalse();

    publish().click();
    fixture.detectChanges();
    flush();
    const ack = el().querySelector<HTMLInputElement>('.rdt-ack input')!;
    ack.checked = true;
    ack.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rdt-publish-go')!.click();
    fixture.detectChanges();
    expect(api.publish).toHaveBeenCalledWith(3);
  }));

  it('a draft published meanwhile (409) shows the API words and turns read only', () => {
    setup({ version: '3' }, WRITE, {}, (a) => a.update.and.returnValue(throwError(() => http409('DRIVER_TERMS_ALREADY_PUBLISHED', 'هذه النسخة منشورة بالفعل.'))));
    api.get.and.returnValue(of(detail(3)));
    type('#rdt-bodyAr', 'نص معدّل');
    el().querySelector<HTMLButtonElement>('.rdt-save')!.click();
    fixture.detectChanges();
    expect(api.get).toHaveBeenCalledWith(3);
    expect(el().querySelector('.rdt-locked')).not.toBeNull();
    expect(el().querySelector<HTMLInputElement>('#rdt-bodyAr')!.readOnly).toBeTrue();
  });

  it('view only: a draft is shown read only, without save or publish', () => {
    setup({ version: '3' }, READ);
    expect(el().querySelector('.rdt-readonly')).not.toBeNull();
    expect(el().querySelector('.rdt-save')).toBeNull();
    expect(el().querySelector('.rdt-ready')).toBeNull();
    expect(el().querySelector<HTMLInputElement>('#rdt-titleAr')!.readOnly).toBeTrue();
  });

  it('an unknown or malformed version shows "not found"', () => {
    setup({ version: '99' });
    expect(el().querySelector('.rd-blocker [data-tone="notFound"]')).not.toBeNull();
    TestBed.resetTestingModule();
    setup({ version: 'abc' });
    expect(api.get).not.toHaveBeenCalled();
    expect(el().querySelector('.rd-blocker [data-tone="notFound"]')).not.toBeNull();
  });
});

// ── Title in the page's language (BUG-5095) ──────────────────────────────────

describe('termsTitle (BUG-5095)', () => {
  const t = (currentLang: string) => ({ currentLang }) as TranslateService;

  it('English on /en, Arabic otherwise; each falls back to the other; "—" when both are empty', () => {
    expect(termsTitle(t('en'), { titleAr: 'شروط', titleEn: 'Terms' })).toBe('Terms');
    expect(termsTitle(t('ar'), { titleAr: 'شروط', titleEn: 'Terms' })).toBe('شروط');
    expect(termsTitle(t('en'), { titleAr: 'شروط', titleEn: '   ' })).toBe('شروط');
    expect(termsTitle(t('ar'), { titleAr: '', titleEn: 'Terms' })).toBe('Terms');
    expect(termsTitle(t('en'), { titleAr: '', titleEn: '' })).toBe('—');
  });
});

// ── Acceptances ───────────────────────────────────────────────────────────────

describe('RideDriverTermsAcceptancesComponent (TAS-3736)', () => {
  let fixture: ComponentFixture<RideDriverTermsAcceptancesComponent>;
  let api: ReturnType<typeof fakeApi>;
  let ctx: ReturnType<typeof baseProviders>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(version: string, query: Record<string, string> = {}, page = PAGE({
    items: [
      { driverId: DRIVER, driverName: 'محمد أحمد', acceptedAtUtc: '2026-12-20T11:30:00Z', platform: 'ios', appVersion: '1.4.2', ipAddress: '203.0.113.5' },
      { driverId: 'c0ffee00-0000-4000-8000-000000000001', driverName: null, acceptedAtUtc: '2026-12-20T11:00:00Z', platform: 'android', appVersion: null, ipAddress: null },
    ],
    totalCount: 42, pageSize: 20, totalPages: 3,
  }), opts: { uiLang?: 'ar' | 'en'; tweak?: (a: ReturnType<typeof fakeApi>) => void } = {}) {
    api = fakeApi();
    api.acceptances.and.returnValue(of(page));
    opts.tweak?.(api);
    ctx = baseProviders(api, READ, `${BASE}/${version}/acceptances`);
    TestBed.configureTestingModule({
      imports: [RideDriverTermsAcceptancesComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [...ctx.providers, { provide: ActivatedRoute, useValue: route({ version }, query) }],
    });
    if (opts.uiLang) TestBed.inject(TranslateService).use(opts.uiLang);
    fixture = TestBed.createComponent(RideDriverTermsAcceptancesComponent);
    fixture.detectChanges();
  }

  it('shows who has not accepted on top, then who did, with the page from the URL', fakeAsync(() => {
    setup('2', { page: '2' });
    expect(api.acceptances).toHaveBeenCalledWith(2, 2, 20);
    // The numbers count up together (screen readers get the real ones at once).
    expect(el().querySelector('.rdt-fig-pending b')!.getAttribute('aria-label')).toBe('8');
    tick(1000);
    fixture.detectChanges();
    expect(el().querySelector('.rdt-fig-pending b')!.textContent).toContain('8');
    expect(el().querySelector('.rdt-ring')!.textContent).toContain('84%');
    const rows = el().querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('محمد أحمد');
    expect(rows[0].textContent).toContain('iOS');
    expect(rows[0].textContent).toContain('203.0.113.5');
    expect(rows[1].textContent).toContain('d3.ride.driverTerms.acc.noName');
    expect(rows[1].textContent).toContain('#C0FFEE00');
  }));

  it('one grey letter, the platform in words, "not recorded" instead of a dash; no version column when none has one', () => {
    setup('2');
    const rows = el().querySelectorAll('tbody tr.rdt-acc-row');
    expect(rows[0].querySelector('.rdt-acc-avatar')!.textContent!.trim()).toBe('م');
    expect(rows[1].querySelector('.rdt-acc-avatar')!.textContent!.trim()).toBe('?');
    expect(rows[0].querySelector('.rdt-acc-ip')!.textContent).toContain('203.0.113.5');
    expect(rows[0].querySelector('.rdt-acc-ago')).not.toBeNull();
    expect(rows[1].textContent).toContain('Android');
    expect(rows[1].querySelectorAll('.rdt-acc-muted').length).toBe(2);
    expect(el().querySelectorAll('thead th').length).toBe(5);
    TestBed.resetTestingModule();
    setup('2', {}, PAGE({ items: [{ driverId: DRIVER, driverName: 'محمد', acceptedAtUtc: '2026-12-20T11:30:00Z', platform: null, appVersion: null, ipAddress: null }], totalCount: 1, pageSize: 20, totalPages: 1 }));
    expect(el().querySelectorAll('thead th').length).toBe(4);
    expect(el().querySelector('tbody tr')!.textContent).toContain('d3.ride.driverTerms.acc.platformUnknown');
  });

  it('another page on its way: grey rows stand in for the table', () => {
    setup('2');
    fixture.componentInstance.status.set('loading');
    fixture.detectChanges();
    expect(el().querySelectorAll('.rdt-acc-skel').length).toBe(5);
    expect(el().querySelector('.rdt-acc-row')).toBeNull();
  });

  it('a captain opens their page; the pager moves through the URL', () => {
    setup('2');
    (el().querySelector('tbody tr') as HTMLElement).click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`/ar/d3/ride/captains/${DRIVER}`);
    el().querySelectorAll<HTMLButtonElement>('.rs-pager button')[1].click();
    expect(ctx.router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { page: 2 }, queryParamsHandling: 'merge' }));
  });

  it('an earlier version says which one is in force now', () => {
    setup('1');
    expect(el().querySelector('.rdt-previous-note')).not.toBeNull();
  });

  // BUG-5095: the title under "Version N acceptances" follows the page language and is isolated from the sentence.
  it('on /en the title is the English one, in <bdi>, before "published on"', () => {
    setup('2', {}, undefined, { uiLang: 'en' });
    const sub = el().querySelector('.rs-sub')!;
    expect(sub.querySelector('bdi.rdt-title-text')!.textContent!.trim()).toBe('Terms 2');
    expect(sub.textContent).not.toContain('شروط 2');
    expect(sub.textContent).toContain('d3.ride.driverTerms.acc.publishedOn');
  });

  it('on /en with no English title it falls back to the Arabic one; on /ar it is the Arabic one', () => {
    setup('2', {}, undefined, { uiLang: 'en', tweak: (a) => a.get.and.returnValue(of(detail(2, { titleEn: '  ' }))) });
    expect(el().querySelector('.rs-sub bdi.rdt-title-text')!.textContent!.trim()).toBe('شروط 2');
    TestBed.resetTestingModule();
    setup('2', {}, undefined, { uiLang: 'ar' });
    expect(el().querySelector('.rs-sub bdi.rdt-title-text')!.textContent!.trim()).toBe('شروط 2');
  });

  it('an unknown version shows "not found"', () => {
    setup('9');
    expect(el().querySelector('.rd-blocker [data-tone="notFound"]')).not.toBeNull();
  });
});

// ── BUG-5139: approved captains counted in their plural form ──────────────────

describe('Captain terms: approved captains by count (BUG-5139)', () => {
  // As in src/assets/i18n/ar.json and en.json.
  const forms = (tail: string) => ({
    one: `من كابتن واحد معتمد${tail}`, two: `من كابتنَين معتمدَين${tail}`, few: `من {{count}} كباتن معتمدين${tail}`,
    many: `من {{count}} كابتنًا معتمدًا${tail}`, other: `من {{count}} كابتن معتمد${tail}`,
  });
  const AR = { d3: { ride: { driverTerms: {
    kpi: { ofApproved: forms('') },
    editor: { acceptedOf: {
      one: '{{n}} من كابتن واحد معتمد', two: '{{n}} من كابتنَين معتمدَين', few: '{{n}} من {{count}} كباتن معتمدين',
      many: '{{n}} من {{count}} كابتنًا معتمدًا', other: '{{n}} من {{count}} كابتن معتمد',
    } },
    acc: { pendingHint: forms('، ولا يستطيعون الاتصال حتى يوافقوا'), pendingHintOld: forms(' على هذه النسخة بالذات') },
  } } } };
  const EN = { d3: { ride: { driverTerms: {
    kpi: { ofApproved: { one: 'of 1 approved captain', other: 'of {{count}} approved captains' } },
    editor: { acceptedOf: { one: '{{n}} of 1 approved captain', other: '{{n}} of {{count}} approved captains' } },
    acc: {
      pendingHint: { one: "of 1 approved captain; they can't go online until they accept", other: "of {{count}} approved captains; they can't go online until they accept" },
      pendingHintOld: { one: 'of 1 approved captain, for this very version', other: 'of {{count}} approved captains, for this very version' },
    },
  } } } };

  // Approved captains → the Arabic words after "من".
  const CASES: [number, string][] = [
    [1, 'من كابتن واحد معتمد'],
    [2, 'من كابتنَين معتمدَين'],
    [9, 'من 9 كباتن معتمدين'],
    [11, 'من 11 كابتنًا معتمدًا'],
    [100, 'من 100 كابتن معتمد'],
  ];

  function mount<T>(cmp: Type<T>, approved: number, lang: 'ar' | 'en', url: string, params?: Record<string, string>) {
    const api = fakeApi();
    api.acceptances.and.returnValue(of(PAGE({ approvedDriversCount: approved })));
    const ctx = baseProviders(api, READ, url);
    TestBed.configureTestingModule({
      imports: [cmp, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [...ctx.providers, ...(params ? [{ provide: ActivatedRoute, useValue: route(params) }] : [])],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', AR);
    t.setTranslation('en', EN);
    t.use(lang);
    const fixture = TestBed.createComponent(cmp);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const text = (root: HTMLElement, sel: string) => root.querySelector(sel)!.textContent!.trim();

  for (const [approved, words] of CASES) {
    it(`/ar with ${approved} approved: the list card, the version ring and the acceptances say «${words}»`, () => {
      expect(text(mount(RideDriverTermsComponent, approved, 'ar', BASE), '.rdt-kpi-value small')).toBe(words);
      TestBed.resetTestingModule();
      expect(text(mount(RideDriverTermsEditorComponent, approved, 'ar', `${BASE}/2`, { version: '2' }), '.rdt-ring-text strong'))
        .toBe(`20 ${words}`);
      TestBed.resetTestingModule();
      expect(text(mount(RideDriverTermsAcceptancesComponent, approved, 'ar', `${BASE}/2/acceptances`, { version: '2' }), '.rdt-fig-pending small'))
        .toBe(`${words}، ولا يستطيعون الاتصال حتى يوافقوا`);
      TestBed.resetTestingModule();
      expect(text(mount(RideDriverTermsAcceptancesComponent, approved, 'ar', `${BASE}/1/acceptances`, { version: '1' }), '.rdt-fig-pending small'))
        .toBe(`${words} على هذه النسخة بالذات`);
    });
  }

  it('/en takes one / other', () => {
    expect(text(mount(RideDriverTermsComponent, 1, 'en', BASE), '.rdt-kpi-value small')).toBe('of 1 approved captain');
    TestBed.resetTestingModule();
    expect(text(mount(RideDriverTermsComponent, 9, 'en', BASE), '.rdt-kpi-value small')).toBe('of 9 approved captains');
    TestBed.resetTestingModule();
    expect(text(mount(RideDriverTermsEditorComponent, 9, 'en', `${BASE}/2`, { version: '2' }), '.rdt-ring-text strong')).toBe('20 of 9 approved captains');
    TestBed.resetTestingModule();
    expect(text(mount(RideDriverTermsAcceptancesComponent, 1, 'en', `${BASE}/2/acceptances`, { version: '2' }), '.rdt-fig-pending small'))
      .toBe("of 1 approved captain; they can't go online until they accept");
  });
});

// ── Sidebar ───────────────────────────────────────────────────────────────────

describe('withRideDriverTerms (TAS-3736)', () => {
  const captainsGroup = { key: 'ride-captains', title: 'الكباتن', order: 20, platform: 'ride' as const };
  const ride = (key: string, link: string, group: NavItem['group'] = captainsGroup): NavItem => ({ id: key, key, title: key, link, group, platform: 'ride' });
  const base = (): NavItem[] => [
    ride('ride-dashboard', '/d3/ride/dashboard', null),
    ride('ride-drivers-approvals', '/d3/ride/approvals'),
    ride('ride-drivers', '/d3/ride/captains'),
    ride('ride-zones', '/d3/ride/zones', { key: 'ride-pricing', title: 'التسعير', order: 30, platform: 'ride' }),
  ];

  it('adds the terms right after the captains, in their section, once', () => {
    const items = withRideDriverTerms(base());
    expect(items.map((i) => i.key)).toEqual(['ride-dashboard', 'ride-drivers-approvals', 'ride-drivers', 'ride-driver-terms', 'ride-zones']);
    expect(items[3]).toEqual(jasmine.objectContaining({
      link: '/d3/ride/captain-terms', translationKey: 'd3.ride.nav.pages.captain-terms', title: '', platform: 'ride', id: 'ride-drivers:terms',
    }));
    expect(items[3].group).toBe(captainsGroup);
    expect(withRideDriverTerms(items)).toBe(items);
  });

  it('adds nothing without a captains entry (no RideDrivers.View)', () => {
    const items = base().filter((i) => i.key !== 'ride-drivers');
    expect(withRideDriverTerms(items)).toBe(items);
  });
});
