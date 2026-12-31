import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick as advance } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { NavItem, withRideDriverTerms, withRideRiderTerms } from '../../../../services/sidebar.service';
import {
  RideRiderTermsAcceptancesPage, RideRiderTermsBody, RideRiderTermsDetail, RideRiderTermsSummary,
} from '../../interfaces/ride-rider-terms.model';
import { RideRiderTermsApi, RideRiderTermsHttpService } from '../../services/ride-rider-terms.service';
import { parseRideRiderTermsError } from '../../utils/ride-rider-terms-errors';
import {
  toRiderTermsAcceptancesPage, toRiderTermsDetail, toRiderTermsList,
} from '../../utils/ride-rider-terms-normalize';
import { RideRiderTermsAcceptancesComponent } from './acceptances/ride-rider-terms-acceptances.component';
import { RideRiderTermsEditorComponent } from './editor/ride-rider-terms-editor.component';
import { diffTermsLines, readRiderTermsPage, riderTermsBaseUrl } from './ride-rider-terms-format';
import { RideRiderTermsComponent } from './ride-rider-terms.component';

const BASE = '/ar/d3/ride/rider-terms';

function summary(version: number, over: Partial<RideRiderTermsSummary> = {}): RideRiderTermsSummary {
  return {
    version, titleAr: `شروط ${version}`, titleEn: `Terms ${version}`, isPublished: true,
    publishedAtUtc: '2026-12-27T08:17:00Z', acceptedCount: 10 * version, ...over,
  };
}

function detail(version: number, over: Partial<RideRiderTermsDetail> = {}): RideRiderTermsDetail {
  return {
    ...summary(version), bodyAr: `نص ${version}`, bodyEn: `Text ${version}`, createdBy: 'Admin', createdAtUtc: '2026-12-26T09:00:00Z', ...over,
  };
}

const DRAFT3 = { isPublished: false, publishedAtUtc: null, acceptedCount: 0 };

const VERSIONS = (): RideRiderTermsSummary[] => [summary(3, DRAFT3), summary(2, { acceptedCount: 1284 }), summary(1, { acceptedCount: 3907 })];

const PAGE = (over: Partial<RideRiderTermsAcceptancesPage> = {}): RideRiderTermsAcceptancesPage => ({
  items: [], totalCount: 0, pageNumber: 1, pageSize: 20, totalPages: 1, ...over,
});

const http409 = (errorCode: string, message = 'رسالة الخادم') => new HttpErrorResponse({ status: 409, error: { errorCode, message } });

/** A fake API whose answers each test may change. */
function fakeApi() {
  return {
    list: jasmine.createSpy('list').and.callFake((): Observable<RideRiderTermsSummary[]> => of(VERSIONS())),
    get: jasmine.createSpy('get').and.callFake((v: number): Observable<RideRiderTermsDetail | null> =>
      of(v === 3 ? detail(3, DRAFT3) : v > 3 ? null : detail(v))),
    create: jasmine.createSpy('create').and.callFake((b: RideRiderTermsBody) => of(detail(4, { ...b, ...DRAFT3 }))),
    update: jasmine.createSpy('update').and.callFake((v: number, b: RideRiderTermsBody) => of(detail(v, { ...b, ...DRAFT3 }))),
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
      { provide: RideRiderTermsApi, useValue: api },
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

const READ = ['RideTrips.View'];
const WRITE = ['RideTrips.View', 'RideTrips.Manage'];

function tick(input: HTMLInputElement) {
  input.checked = true;
  input.dispatchEvent(new Event('change'));
}

// ── Reading the relay ─────────────────────────────────────────────────────────

describe('Rider terms: reading the relay (TAS-3815)', () => {
  it('reads the versions newest first, dropping rows without a version', () => {
    const list = toRiderTermsList([summary(1), { titleAr: 'x' }, summary(3, DRAFT3), summary(2)]);
    expect(list.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(list[0].isPublished).toBeFalse();
    expect(toRiderTermsList({ data: [summary(5)] })[0].version).toBe(5);
    expect(toRiderTermsList(null)).toEqual([]);
  });

  it('reads one version (also wrapped in data), keeping the body as written', () => {
    const d = toRiderTermsDetail({ data: { ...detail(1), bodyAr: ' أولًا\n\nثانيًا ', createdBy: 'AI Test Admin' } })!;
    expect(d.version).toBe(1);
    expect(d.bodyAr).toBe(' أولًا\n\nثانيًا ');
    expect(d.createdBy).toBe('AI Test Admin');
    expect(toRiderTermsDetail({ titleAr: 'x' })).toBeNull();
  });

  it('reads the acceptances: riderId / riderName first, the usual alternatives after; a row without an id stays', () => {
    const p = toRiderTermsAcceptancesPage({
      items: [
        { riderId: 'r-1', riderName: 'سارة', acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'IOS', appVersion: '3.2.0', ipAddress: '185.12.44.7' },
        { userId: 'u-2', name: 'محمد', platform: 'android' },
        { acceptedAtUtc: '2026-12-27T09:02:00Z' },
        'junk',
      ],
      totalCount: 41, pageNumber: 2, pageSize: 20,
    }, { pageNumber: 1, pageSize: 20 });
    expect(p.items.length).toBe(3);
    expect(p.items[0]).toEqual(jasmine.objectContaining({ riderId: 'r-1', riderName: 'سارة', platform: 'ios' }));
    expect(p.items[1]).toEqual(jasmine.objectContaining({ riderId: 'u-2', riderName: 'محمد' }));
    expect(p.items[2].riderId).toBeNull();
    expect(p.items[2].riderName).toBeNull();
    expect(p.totalPages).toBe(3);
    // No approved-riders count on this API.
    expect('notAcceptedCount' in p).toBeFalse();
  });

  it('what test answered on 27/12: an empty acceptances page', () => {
    const p = toRiderTermsAcceptancesPage({ items: [], totalCount: 0 }, { pageNumber: 1, pageSize: 20 });
    expect(p.items).toEqual([]);
    expect(p.totalCount).toBe(0);
    expect(p.totalPages).toBe(1);
  });

  it('errors: each RIDER_TERMS code has its place, and only a known code shows the API words', () => {
    const e = (status: number, errorCode?: string, message = 'نص الخادم') =>
      parseRideRiderTermsError(new HttpErrorResponse({ status, error: { errorCode, message } }));
    expect(e(400, 'RIDER_TERMS_TITLE_REQUIRED').target).toBe('title');
    expect(e(400, 'RIDER_TERMS_TITLE_TOO_LONG').target).toBe('title');
    expect(e(400, 'RIDER_TERMS_BODY_REQUIRED').target).toBe('body');
    expect(e(400, 'RIDER_TERMS_BODY_TOO_LONG').target).toBe('body');
    expect(e(409, 'RIDER_TERMS_ALREADY_PUBLISHED').target).toBe('published');
    expect(e(409, 'RIDER_TERMS_ALREADY_PUBLISHED').apiMessage).toBe('نص الخادم');
    expect(e(409, 'RIDER_TERMS_VERSION_OUTDATED').target).toBe('outdated');
    expect(e(409, 'RIDER_TERMS_VERSION_CONFLICT').target).toBe('conflict');
    expect(e(404, 'RIDER_TERMS_VERSION_NOT_FOUND').target).toBe('notFound');
    expect(e(404, 'RIDE_ADMIN_NOT_CONFIGURED').target).toBe('unavailable');
    expect(e(404, 'RIDE_ADMIN_NOT_CONFIGURED').apiMessage).toBeNull();
    // A captain code is not ours: generic place, our own words.
    expect(e(409, 'DRIVER_TERMS_ALREADY_PUBLISHED').target).toBe('conflict');
    expect(e(409, 'DRIVER_TERMS_ALREADY_PUBLISHED').apiMessage).toBeNull();
    expect(e(401).target).toBe('forbidden');
    expect(e(403).target).toBe('forbidden');
    expect(e(500).target).toBe('general');
    expect(e(400, 'RIDER_TERMS_TITLE_REQUIRED').messageKey).toBe('d3.ride.riderTerms.errors.title');
    expect(parseRideRiderTermsError(new HttpErrorResponse({ status: 0 })).target).toBe('network');
  });

  it('the changes from one text to another, line by line (blank lines left out)', () => {
    expect(diffTermsLines('أ\nب\nج', 'أ\n\nج\nد')).toEqual([
      { kind: 'same', text: 'أ' }, { kind: 'del', text: 'ب' }, { kind: 'same', text: 'ج' }, { kind: 'add', text: 'د' },
    ]);
    expect(diffTermsLines('', 'جديد')).toEqual([{ kind: 'add', text: 'جديد' }]);
    expect(diffTermsLines('نفسه', 'نفسه')).toEqual([{ kind: 'same', text: 'نفسه' }]);
  });

  it('addresses from the URL stay on the rider pages', () => {
    expect(riderTermsBaseUrl('/ar/d3/ride/rider-terms/3/acceptances?page=2')).toBe(BASE);
    expect(riderTermsBaseUrl('/en/d3/ride/rider-terms')).toBe('/en/d3/ride/rider-terms');
    expect(riderTermsBaseUrl('/somewhere/else')).toBe('/d3/ride/rider-terms');
    expect(readRiderTermsPage('2')).toBe(2);
    expect(readRiderTermsPage('-1')).toBe(1);
    expect(readRiderTermsPage(null)).toBe(1);
  });
});

describe('RideRiderTermsHttpService (TAS-3815)', () => {
  let svc: RideRiderTermsHttpService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), RideRiderTermsHttpService] });
    svc = TestBed.inject(RideRiderTermsHttpService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('calls api/admin/ride/rider-terms on each route with the right method and body (never driver-terms)', () => {
    const body: RideRiderTermsBody = { titleAr: 'ع', titleEn: 'T', bodyAr: 'ن', bodyEn: 'B' };
    svc.list().subscribe();
    svc.get(2).subscribe();
    svc.create(body).subscribe();
    svc.update(3, body).subscribe();
    svc.publish(3).subscribe();
    svc.acceptances(2, 3, 20).subscribe();

    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/api/admin/ride/rider-terms')).flush([]);
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/api/admin/ride/rider-terms/2')).flush(detail(2));
    const create = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/admin/ride/rider-terms'));
    expect(create.request.body).toEqual(body);
    create.flush(detail(4));
    const update = http.expectOne((r) => r.method === 'PUT' && r.url.endsWith('/api/admin/ride/rider-terms/3'));
    expect(update.request.body).toEqual(body);
    update.flush(detail(3));
    // The relay adds confirm: true itself; the page only calls after its own confirmation.
    const publish = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/admin/ride/rider-terms/3/publish'));
    expect(publish.request.body).toEqual({});
    publish.flush(detail(3));
    const acc = http.expectOne((r) => r.url.endsWith('/api/admin/ride/rider-terms/2/acceptances'));
    expect(acc.request.params.get('pageNumber')).toBe('3');
    expect(acc.request.params.get('pageSize')).toBe('20');
    acc.flush(PAGE());
    http.expectNone((r) => r.url.includes('driver-terms'));
  });
});

// ── The overview ──────────────────────────────────────────────────────────────

describe('RideRiderTermsComponent: the overview (TAS-3815)', () => {
  let fixture: ComponentFixture<RideRiderTermsComponent>;
  let api: ReturnType<typeof fakeApi>;
  let ctx: ReturnType<typeof baseProviders>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(permissions: string[], tweak?: (a: ReturnType<typeof fakeApi>) => void) {
    api = fakeApi();
    tweak?.(api);
    ctx = baseProviders(api, permissions);
    TestBed.configureTestingModule({
      imports: [RideRiderTermsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: ctx.providers,
    });
    fixture = TestBed.createComponent(RideRiderTermsComponent);
    fixture.detectChanges();
  }

  it('reads the list only: no version text and no acceptances are fetched for the overview', () => {
    setup(WRITE);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.get).not.toHaveBeenCalled();
    expect(api.acceptances).not.toHaveBeenCalled();
  });

  it('counts on top (no titles, no buttons), every version once in the history', () => {
    setup(WRITE);
    expect(el().querySelector('.rrt-kpi-current .rs-kpi-value')!.textContent).toContain('d3.ride.riderTerms.versionN');
    expect(el().querySelector('.rrt-kpi-accepted .rs-kpi-value')!.textContent).toContain('1284');
    expect(el().querySelector('.rrt-kpi-draft')!.classList).toContain('is-warn');
    expect(el().querySelector('.rrt-kpis button')).toBeNull();
    expect(el().querySelector('.rrt-kpis bdi')).toBeNull();
    const rows = el().querySelectorAll<HTMLElement>('.rrt-row');
    expect(Array.from(rows).map((r) => r.dataset['state'])).toEqual(['draft', 'current', 'previous']);
    expect(rows[1].querySelector('.rrt-acc-n')!.textContent).toContain('1284');
  });

  it('actions at the row end: the draft edits / publishes; published rows view their text and acceptances', () => {
    setup(WRITE);
    const rows = el().querySelectorAll<HTMLElement>('.rrt-row');
    const acts = (r: HTMLElement) => Array.from(r.querySelectorAll('.rrt-acts button')).map((b) => b.classList[1]);
    expect(acts(rows[0])).toEqual(['rrt-edit-btn', 'rrt-publish-btn']);
    expect(acts(rows[1])).toEqual(['rrt-view-btn', 'rrt-acc-btn']);
    expect(acts(rows[2])).toEqual(['rrt-view-btn', 'rrt-acc-btn']);
    // Each icon names its own version.
    expect(rows[1].querySelector('.rrt-acc-btn')!.getAttribute('aria-label')).toBe('d3.ride.riderTerms.actions.acceptances');
    rows[1].querySelector<HTMLButtonElement>('.rrt-acc-btn')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/2/acceptances`);
    expect(ctx.router.navigateByUrl).toHaveBeenCalledTimes(1);
    rows[2].querySelector<HTMLButtonElement>('.rrt-view-btn')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/1`);
    expect(ctx.router.navigateByUrl).toHaveBeenCalledTimes(2);
    rows[0].querySelector<HTMLButtonElement>('.rrt-edit-btn')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/3`);
  });

  it('view only: the draft row offers viewing its text instead of edit / publish', () => {
    setup(READ);
    const draftRow = el().querySelector<HTMLElement>('.rrt-row[data-state="draft"]')!;
    expect(draftRow.querySelector('.rrt-view-btn')).not.toBeNull();
    expect(draftRow.querySelector('.rrt-acc-btn')).toBeNull();
  });

  it('one draft at a time: the head button continues the draft; without one it writes a new one', () => {
    setup(WRITE);
    el().querySelector<HTMLButtonElement>('.rs-head .rrt-new')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/3`);
    TestBed.resetTestingModule();
    setup(WRITE, (a) => a.list.and.returnValue(of([summary(2), summary(1)])));
    expect(el().querySelector('.rrt-kpi-draft')!.classList).not.toContain('is-warn');
    el().querySelector<HTMLButtonElement>('.rs-head .rrt-new')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/new`);
  });

  it('view only (RideTrips.View without Manage): no new / edit / publish anywhere', () => {
    setup(READ);
    expect(el().querySelector('.rrt-new')).toBeNull();
    expect(el().querySelector('.rrt-edit-btn')).toBeNull();
    expect(el().querySelector('.rrt-publish-btn')).toBeNull();
    expect(el().querySelectorAll('.rrt-row').length).toBe(3);
  });

  it('a captain permission does not write the rider terms', () => {
    setup(['RideTrips.View', 'RideDrivers.Review']);
    expect(el().querySelector('.rrt-publish-btn')).toBeNull();
  });

  it('only a draft so far: no version in force yet', () => {
    setup(WRITE, (a) => a.list.and.returnValue(of([summary(1, DRAFT3)])));
    expect(el().querySelector('.rrt-kpi-current .rs-kpi-value')!.textContent!.trim()).toBe('—');
    expect(el().querySelector('.rrt-kpi-current .rs-kpi-hint')!.textContent).toContain('d3.ride.riderTerms.current.none');
    expect(el().querySelector('.rrt-kpi-draft')!.classList).toContain('is-warn');
  });

  it('nothing written yet: the first-use steps, and a manager writes the first draft', () => {
    setup(WRITE, (a) => a.list.and.returnValue(of([])));
    expect(el().querySelector('.rrt-empty')).not.toBeNull();
    expect(el().querySelectorAll('.rrt-steps li').length).toBe(3);
    el().querySelector<HTMLButtonElement>('.rrt-empty .rrt-new')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/new`);
  });

  it('a list error replaces the page: 403 → no permission (no retry), Ride down → retry', () => {
    setup(READ, (a) => a.list.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(el().querySelector('.rrt-blocker')!.textContent).toContain('d3.ride.riderTerms.blocker.forbidden.title');
    expect(el().querySelector('.rrt-blocker button')).toBeNull();
    TestBed.resetTestingModule();
    setup(READ, (a) => a.list.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } }))));
    expect(el().querySelector('.rrt-blocker')!.textContent).toContain('d3.ride.riderTerms.blocker.unavailable.title');
    expect(el().querySelector('.rrt-blocker button')).not.toBeNull();
  });

  it('publishing asks first: nothing is sent until the admin ticks and confirms', fakeAsync(() => {
    setup(WRITE);
    el().querySelector<HTMLButtonElement>('.rrt-row .rrt-publish-btn')!.click();
    fixture.detectChanges();
    flush();
    const go = (): HTMLButtonElement => el().querySelector<HTMLButtonElement>('.rdt-publish-go')!;
    expect(go().disabled).toBeTrue();
    expect(el().querySelector('.rrt-publish')!.textContent).toContain('d3.ride.riderTerms.publish.replaces');
    go().click();
    expect(api.publish).not.toHaveBeenCalled();

    tick(el().querySelector<HTMLInputElement>('.rdt-ack input')!);
    fixture.detectChanges();
    expect(go().disabled).toBeFalse();
    go().click();
    fixture.detectChanges();
    expect(api.publish).toHaveBeenCalledWith(3);
    expect(ctx.toastr.success).toHaveBeenCalledWith('d3.ride.riderTerms.publish.done');
    expect(el().querySelector('.rrt-publish')).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(2);
  }));

  it('a refused publish (a newer version is out) stays in the dialog with the API words and refreshes the list', fakeAsync(() => {
    setup(WRITE, (a) => a.publish.and.returnValue(throwError(() => http409('RIDER_TERMS_VERSION_OUTDATED', 'نُشرت نسخة أحدث.'))));
    el().querySelector<HTMLButtonElement>('.rrt-row .rrt-publish-btn')!.click();
    fixture.detectChanges();
    flush();
    tick(el().querySelector<HTMLInputElement>('.rdt-ack input')!);
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rdt-publish-go')!.click();
    fixture.detectChanges();
    expect(el().querySelector('.rrt-publish-error')!.textContent).toContain('نُشرت نسخة أحدث.');
    expect(api.list).toHaveBeenCalledTimes(2);
  }));

  it('the first publish says it is the first version', fakeAsync(() => {
    setup(WRITE, (a) => a.list.and.returnValue(of([summary(1, DRAFT3)])));
    el().querySelector<HTMLButtonElement>('.rrt-row .rrt-publish-btn')!.click();
    fixture.detectChanges();
    flush();
    expect(el().querySelector('.rrt-publish')!.textContent).toContain('d3.ride.riderTerms.publish.first');
  }));
});

// ── One version ───────────────────────────────────────────────────────────────

describe('RideRiderTermsEditorComponent (TAS-3815)', () => {
  let fixture: ComponentFixture<RideRiderTermsEditorComponent>;
  let api: ReturnType<typeof fakeApi>;
  let ctx: ReturnType<typeof baseProviders>;
  const el = (): HTMLElement => fixture.nativeElement;
  const cmp = () => fixture.componentInstance;

  function setup(permissions: string[], params: Record<string, string>, query: Record<string, string> = {}, tweak?: (a: ReturnType<typeof fakeApi>) => void) {
    api = fakeApi();
    tweak?.(api);
    ctx = baseProviders(api, permissions, params['version'] ? `${BASE}/${params['version']}` : `${BASE}/new`);
    TestBed.configureTestingModule({
      imports: [RideRiderTermsEditorComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [...ctx.providers, { provide: ActivatedRoute, useValue: route(params, query) }],
    });
    fixture = TestBed.createComponent(RideRiderTermsEditorComponent);
    fixture.detectChanges();
  }

  it('a published version is read only, with its acceptance count and "new version from this text"', () => {
    setup(WRITE, { version: '2' }, {}, (a) => a.list.and.returnValue(of([summary(2), summary(1)])));
    expect(el().querySelector('.rrt-locked')).not.toBeNull();
    expect(el().querySelector<HTMLInputElement>('#rrt-titleAr')!.readOnly).toBeTrue();
    expect(el().querySelector('.rrt-save')).toBeNull();
    // The acceptances are one button in the header (with the count), not a second card.
    expect(el().querySelector('.rrt-acc-card')).toBeNull();
    el().querySelector<HTMLButtonElement>('.rs-head .rrt-acc-btn')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/2/acceptances`);
    expect(api.acceptances).not.toHaveBeenCalled();
    el().querySelector<HTMLButtonElement>('.rrt-copy-btn')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/new?from=2`);
  });

  it('a draft saves with PUT (trimmed), then publishes after the dialog', fakeAsync(() => {
    setup(WRITE, { version: '3' });
    expect(el().querySelector('.rrt-locked')).toBeNull();
    cmp().setValue('titleAr', '  عنوان جديد  ');
    fixture.detectChanges();
    expect(el().querySelector<HTMLButtonElement>('.rrt-publish-btn')!.disabled).toBeTrue();
    el().querySelector<HTMLButtonElement>('.rrt-save')!.click();
    fixture.detectChanges();
    expect(api.update).toHaveBeenCalledWith(3, { titleAr: 'عنوان جديد', titleEn: 'Terms 3', bodyAr: 'نص 3', bodyEn: 'Text 3' });
    expect(ctx.toastr.success).toHaveBeenCalledWith('d3.ride.riderTerms.editor.saved');

    const publishBtn = el().querySelector<HTMLButtonElement>('.rrt-publish-btn')!;
    expect(publishBtn.disabled).toBeFalse();
    publishBtn.click();
    fixture.detectChanges();
    flush();
    tick(el().querySelector<HTMLInputElement>('.rdt-ack input')!);
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rdt-publish-go')!.click();
    fixture.detectChanges();
    expect(api.publish).toHaveBeenCalledWith(3);
  }));

  it('checks the four fields before sending: an empty English text is not sent, and its field opens', () => {
    setup(WRITE, { version: '3' });
    cmp().setValue('bodyEn', '   ');
    cmp().toggleSecondary('body');
    fixture.detectChanges();
    expect(el().querySelector('#rrt-bodyEn')).toBeNull();
    el().querySelector<HTMLButtonElement>('.rrt-save')!.click();
    fixture.detectChanges();
    expect(api.update).not.toHaveBeenCalled();
    expect(cmp().errors().bodyEn).toBe('d3.ride.riderTerms.errors.bodyRequired');
    expect(el().querySelector('#rrt-bodyEn')!.classList).toContain('is-bad');
  });

  it('"before publishing" counts the steps and says what is still missing under "Publish"', () => {
    setup(WRITE, { version: '3' });
    cmp().setValue('titleEn', '');
    fixture.detectChanges();
    expect(cmp().doneCount()).toBe(3); // the English title is empty and the change isn't saved
    expect(el().querySelector('.rrt-progress')?.textContent).toContain('d3.ride.riderTerms.editor.checkProgress');
    expect(el().querySelector('.rrt-missing')).not.toBeNull();
    expect(cmp().missingText()).toContain('d3.ride.riderTerms.editor.check.titleEn');
    expect(cmp().missingText()).toContain('d3.ride.riderTerms.editor.check.saved');
    cmp().setValue('titleEn', 'Terms 3');
    fixture.detectChanges();
    expect(el().querySelector('.rrt-missing')).toBeNull(); // back to the saved text: ready
  });

  it('a draft compares its text with the version in force, read once when asked', () => {
    setup(WRITE, { version: '3' });
    api.get.calls.reset();
    cmp().setValue('bodyAr', 'نص 2\nسطر جديد');
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rrt-compare-link')!.click();
    fixture.detectChanges();
    expect(api.get).toHaveBeenCalledOnceWith(2);
    const lines = Array.from(el().querySelectorAll('.rrt-compare .rrt-dl')).map((l) => [l.className, l.textContent?.trim()]);
    expect(lines).toContain([jasmine.stringContaining('is-add'), 'سطر جديد']);
    cmp().closeCompare();
    fixture.detectChanges();
    expect(el().querySelector('.rrt-compare')).toBeNull();
    cmp().openCompare();
    expect(api.get).toHaveBeenCalledTimes(1); // the published text is kept
  });

  it('BUG-5285: only the terms lines take their language direction; "no change" and the labels keep the page direction', () => {
    setup(WRITE, { version: '3' });
    cmp().setValue('bodyAr', 'نص 2\nسطر جديد');
    cmp().setValue('bodyEn', 'Text 2'); // the English text as published: "no change"
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rrt-compare-link')!.click();
    fixture.detectChanges();
    const [ar, en] = Array.from(el().querySelectorAll<HTMLElement>('.rrt-compare .rrt-diff-sec'));
    // No direction on the box any more: the page's own words inherit the page's direction.
    expect(el().querySelector('.rrt-compare .rrt-diff[dir]')).toBeNull();
    const same = en.querySelector<HTMLElement>('.rrt-diff-same')!;
    expect(same).not.toBeNull();
    expect(same.closest('[dir="ltr"]')).toBeNull();
    for (const label of Array.from(en.querySelectorAll('.rrt-diff-label'))) expect(label.closest('[dir="ltr"]')).toBeNull();
    // The terms' own lines (title and text) take their language's direction.
    const arLines = Array.from(ar.querySelectorAll('.rrt-dl'));
    expect(arLines.length).toBeGreaterThan(0);
    arLines.forEach((l) => expect(l.getAttribute('dir')).toBe('rtl'));
    const enTitles = Array.from(en.querySelectorAll('.rrt-dl')); // Terms 3 against Terms 2
    expect(enTitles.length).toBeGreaterThan(0);
    enTitles.forEach((l) => expect(l.getAttribute('dir')).toBe('ltr'));
  });

  it('no comparison on a published version, before any version is published, or while the draft has no text', () => {
    setup(WRITE, { version: '3' });
    cmp().setValue('bodyAr', '');
    cmp().setValue('bodyEn', ' ');
    fixture.detectChanges();
    expect(el().querySelector('.rrt-compare-link')).toBeNull();
    TestBed.resetTestingModule();
    setup(WRITE, { version: '2' }, {}, (a) => a.list.and.returnValue(of([summary(2), summary(1)])));
    expect(el().querySelector('.rrt-compare-link')).toBeNull();
    TestBed.resetTestingModule();
    setup(WRITE, { version: '3' }, {}, (a) => a.list.and.returnValue(of([summary(3, DRAFT3)])));
    expect(el().querySelector('.rrt-compare-link')).toBeNull();
  });

  it('English opens under each Arabic field from the button by its label (no tabs)', () => {
    setup(WRITE, {}, {}, (a) => a.list.and.returnValue(of([summary(2)])));
    expect(el().querySelector('.rdt-tabs')).toBeNull();
    expect(el().querySelector('#rrt-titleAr')).not.toBeNull();
    expect(el().querySelector('#rrt-bodyAr')).not.toBeNull();
    expect(el().querySelector('#rrt-titleEn')).toBeNull();
    const toggles = el().querySelectorAll<HTMLButtonElement>('.rrt-lang-toggle');
    expect(toggles.length).toBe(2);
    // Still required: a dot says so while closed.
    expect(toggles[0].querySelector('.rrt-lang-dot')).not.toBeNull();
    toggles[0].click();
    fixture.detectChanges();
    expect(toggles[0].getAttribute('aria-expanded')).toBe('true');
    expect(el().querySelector<HTMLInputElement>('#rrt-titleEn')!.getAttribute('dir')).toBe('ltr');
    expect(el().querySelector('#rrt-bodyEn')).toBeNull();
    toggles[0].click();
    fixture.detectChanges();
    expect(el().querySelector('#rrt-titleEn')).toBeNull();
  });

  it('a version that already has English shows it open; a published one shows both without the buttons', () => {
    setup(WRITE, { version: '3' });
    expect(el().querySelector('#rrt-titleEn')).not.toBeNull();
    expect(el().querySelector('#rrt-bodyEn')).not.toBeNull();
    TestBed.resetTestingModule();
    setup(WRITE, { version: '2' }, {}, (a) => a.list.and.returnValue(of([summary(2), summary(1)])));
    expect(el().querySelector('#rrt-bodyEn')).not.toBeNull();
    expect(el().querySelector('.rrt-lang-toggle')).toBeNull();
  });

  it('the rider app preview shows the text as typed, in Arabic or English, with no extra call', () => {
    setup(WRITE, { version: '3' });
    const preview = (): HTMLElement => el().querySelector('app-ride-rider-terms-preview')!;
    expect(preview().querySelector('.rrp-title')!.textContent).toContain('شروط 3');
    expect(preview().querySelector('.rrp-body')!.textContent).toContain('نص 3');
    expect(preview().querySelector('.rrp-screen')!.getAttribute('dir')).toBe('rtl');

    cmp().setValue('bodyAr', 'بند جديد\nبند ثانٍ');
    fixture.detectChanges();
    expect(preview().querySelector('.rrp-body')!.textContent).toContain('بند جديد');

    preview().querySelector<HTMLButtonElement>('.rrp-seg-en')!.click();
    fixture.detectChanges();
    expect(preview().querySelector('.rrp-title')!.textContent).toContain('Terms 3');
    expect(preview().querySelector('.rrp-cta')!.textContent).toContain('Accept and request trip');
    expect(preview().querySelector('.rrp-screen')!.getAttribute('dir')).toBe('ltr');

    cmp().setValue('bodyEn', '  ');
    fixture.detectChanges();
    expect(preview().querySelector('.rrp-body')!.classList).toContain('is-empty');
    // Only the list and this version were read; the preview calls nothing.
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('the text field has no resize corner', () => {
    setup(WRITE, { version: '3' });
    expect(getComputedStyle(el().querySelector<HTMLTextAreaElement>('#rrt-bodyAr')!).resize).toBe('none');
  });

  it('a new draft is created with POST and opens its own page', () => {
    setup(WRITE, {}, {}, (a) => a.list.and.returnValue(of([summary(2)])));
    cmp().setValue('titleAr', 'ع');
    cmp().setValue('titleEn', 'T');
    cmp().setValue('bodyAr', 'ن');
    cmp().setValue('bodyEn', 'B');
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rrt-save')!.click();
    expect(api.create).toHaveBeenCalledWith({ titleAr: 'ع', titleEn: 'T', bodyAr: 'ن', bodyEn: 'B' });
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/4`, { replaceUrl: true });
  });

  it('?from= starts the new draft from that version\'s text, with nothing saved yet', () => {
    setup(WRITE, {}, { from: '2' }, (a) => a.list.and.returnValue(of([summary(2)])));
    expect(api.get).toHaveBeenCalledWith(2);
    expect(el().querySelector('.rrt-from')).not.toBeNull();
    expect(cmp().values().bodyAr).toBe('نص 2');
    expect(cmp().isNew()).toBeTrue();
    expect(cmp().dirty()).toBeTrue();
  });

  it('one draft at a time: /new while version 3 is a draft points to it', () => {
    setup(WRITE, {});
    expect(el().querySelector('.rrt-one-draft')).not.toBeNull();
  });

  it('/new without RideTrips.Manage says writing needs that permission', () => {
    setup(READ, {}, {}, (a) => a.list.and.returnValue(of([summary(2)])));
    expect(el().querySelector('.rrt-no-write')).not.toBeNull();
  });

  it('view only on a draft: read only, no save or publish', () => {
    setup(READ, { version: '3' });
    expect(el().querySelector('.rrt-readonly')).not.toBeNull();
    expect(el().querySelector('.rrt-save')).toBeNull();
    expect(el().querySelector('.rrt-publish-btn')).toBeNull();
  });

  it('a version that does not exist, or a bad number, shows "not found"', () => {
    setup(WRITE, { version: '9' });
    expect(el().querySelector('.rrt-blocker')!.textContent).toContain('d3.ride.riderTerms.blocker.notFound.title');
    TestBed.resetTestingModule();
    setup(WRITE, { version: 'abc' });
    expect(api.get).not.toHaveBeenCalled();
    expect(el().querySelector('.rrt-blocker')!.textContent).toContain('d3.ride.riderTerms.blocker.notFound.title');
  });

  it('saving a draft someone just published: the API words show and the page turns read only', () => {
    setup(WRITE, { version: '3' }, {}, (a) => {
      a.update.and.returnValue(throwError(() => http409('RIDER_TERMS_ALREADY_PUBLISHED', 'هذه النسخة منشورة.')));
    });
    api.get.and.returnValue(of(detail(3)));
    cmp().setValue('bodyAr', 'نص معدل');
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rrt-save')!.click();
    fixture.detectChanges();
    expect(el().querySelector('.rrt-locked')).not.toBeNull();
    expect(cmp().formError()).toBe('هذه النسخة منشورة.');
  });

  it('a server-side title refusal marks both title fields', () => {
    setup(WRITE, { version: '3' }, {}, (a) => {
      a.update.and.returnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'RIDER_TERMS_TITLE_REQUIRED', message: 'العنوان مطلوب' } })));
    });
    cmp().setValue('titleAr', 'ع');
    fixture.detectChanges();
    el().querySelector<HTMLButtonElement>('.rrt-save')!.click();
    expect(cmp().errors().titleAr).toBe('العنوان مطلوب');
    expect(cmp().errors().titleEn).toBe('العنوان مطلوب');
  });
});

// ── Acceptances ───────────────────────────────────────────────────────────────

describe('RideRiderTermsAcceptancesComponent (TAS-3815)', () => {
  let fixture: ComponentFixture<RideRiderTermsAcceptancesComponent>;
  let api: ReturnType<typeof fakeApi>;
  let ctx: ReturnType<typeof baseProviders>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(version: string, query: Record<string, string> = {}, tweak?: (a: ReturnType<typeof fakeApi>) => void) {
    api = fakeApi();
    tweak?.(api);
    ctx = baseProviders(api, READ, `${BASE}/${version}/acceptances`);
    TestBed.configureTestingModule({
      imports: [RideRiderTermsAcceptancesComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [...ctx.providers, { provide: ActivatedRoute, useValue: route({ version }, query) }],
    });
    fixture = TestBed.createComponent(RideRiderTermsAcceptancesComponent);
    fixture.detectChanges();
  }

  it('lists who accepted, 20 a page, with only the count on top (no approved riders, no share)', fakeAsync(() => {
    setup('2', {}, (a) => a.acceptances.and.returnValue(of(PAGE({
      items: [
        { riderId: 'r-1', riderName: 'سارة العتيبي', acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'ios', appVersion: '3.2.0', ipAddress: '185.12.44.7' },
        { riderId: null, riderName: null, acceptedAtUtc: '2026-12-27T09:02:00Z', platform: 'android', appVersion: null, ipAddress: null },
      ],
      totalCount: 1284, totalPages: 65,
    }))));
    expect(api.acceptances).toHaveBeenCalledWith(2, 1, 20);
    // The count counts up to its value (screen readers get the real number at once).
    expect(el().querySelector('.rrt-acc-total')!.getAttribute('aria-label')).toBe('1284');
    advance(1000);
    fixture.detectChanges();
    expect(el().querySelector('.rrt-acc-total')!.textContent).toContain('1284');
    expect(el().querySelector('.rdt-ring')).toBeNull();
    expect(el().querySelector('.rdt-fig-pending')).toBeNull();
    const rows = el().querySelectorAll('.rrt-acc-row');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('سارة العتيبي');
    expect(rows[0].textContent).toContain('iOS');
    expect(rows[1].textContent).toContain('d3.ride.riderTerms.acc.noName');
    el().querySelector<HTMLButtonElement>('.rrt-next')!.click();
    expect(ctx.router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { page: 2 } }));
  }));

  it('one grey letter, the platform in words (or "unknown"), "not recorded" instead of a dash', () => {
    setup('2', {}, (a) => a.acceptances.and.returnValue(of(PAGE({
      items: [
        { riderId: 'r-1', riderName: 'سارة العتيبي', acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'ios', appVersion: '3.2.0', ipAddress: '185.12.44.7' },
        { riderId: null, riderName: null, acceptedAtUtc: '2026-12-27T09:02:00Z', platform: null, appVersion: null, ipAddress: null },
      ],
      totalCount: 2, totalPages: 1,
    }))));
    const rows = el().querySelectorAll('.rrt-acc-row');
    expect(rows[0].querySelector('.rrt-acc-avatar')!.textContent!.trim()).toBe('س');
    expect(rows[1].querySelector('.rrt-acc-avatar')!.textContent!.trim()).toBe('?');
    expect(rows[0].querySelector('.rrt-acc-ip')!.textContent).toContain('185.12.44.7');
    expect(rows[0].querySelector('.rrt-acc-ago')).not.toBeNull();
    expect(rows[1].textContent).toContain('d3.ride.riderTerms.acc.platformUnknown');
    expect(rows[1].querySelectorAll('.rrt-acc-muted').length).toBe(3);
    expect(el().querySelectorAll('thead th').length).toBe(5);
  });

  it('no rider on the page has an app version: that column is left out', () => {
    setup('2', {}, (a) => a.acceptances.and.returnValue(of(PAGE({
      items: [{ riderId: 'r-1', riderName: 'سارة', acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'android', appVersion: null, ipAddress: null }],
      totalCount: 1, totalPages: 1,
    }))));
    expect(el().querySelectorAll('thead th').length).toBe(4);
    expect(el().querySelector('.rrt-acc-row')!.textContent).toContain('Android');
  });

  it('another page on its way: grey rows stand in for the table', () => {
    setup('2', {}, (a) => a.acceptances.and.returnValue(of(PAGE({
      items: [{ riderId: 'r-1', riderName: 'سارة', acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'ios', appVersion: null, ipAddress: null }],
      totalCount: 30, totalPages: 2,
    }))));
    fixture.componentInstance.status.set('loading');
    fixture.detectChanges();
    expect(el().querySelectorAll('.rrt-acc-skel').length).toBe(5);
    expect(el().querySelector('.rrt-acc-row')).toBeNull();
  });

  it('nobody yet (as on test now): the empty note', () => {
    setup('2');
    expect(el().querySelector('.rrt-acc-empty')!.textContent).toContain('d3.ride.riderTerms.acc.empty.title');
  });

  it('an earlier version says which version riders are asked now; a draft has no acceptances', () => {
    setup('1');
    expect(el().querySelector('.rrt-previous-note')).not.toBeNull();
    TestBed.resetTestingModule();
    setup('3');
    expect(el().querySelector('.rrt-draft-note')).not.toBeNull();
    expect(el().querySelector('.rrt-acc-strip')).toBeNull();
    expect(el().querySelector('.rrt-acc-empty')!.textContent).toContain('d3.ride.riderTerms.acc.empty.draftTitle');
  });

  it('reads ?page= and goes back to the text', () => {
    setup('2', { page: '3' });
    expect(api.acceptances).toHaveBeenCalledWith(2, 3, 20);
    el().querySelector<HTMLButtonElement>('.rrt-view-text')!.click();
    expect(ctx.router.navigateByUrl).toHaveBeenCalledWith(`${BASE}/2`);
  });
});

// ── Real translations ─────────────────────────────────────────────────────────

describe('Rider terms: every key is in ar.json and en.json (TAS-3815)', () => {
  let files: Record<'ar' | 'en', object>;

  beforeAll(async () => {
    const read = async (l: string) => (await fetch(`/assets/i18n/${l}.json`)).json();
    files = { ar: await read('ar'), en: await read('en') };
  });

  /** Text and the attributes people hear or see on hover. */
  function shown(root: HTMLElement): string {
    const attrs = Array.from(root.querySelectorAll('[aria-label],[title],[placeholder]'))
      .map((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a) ?? '').join(' '));
    return `${root.textContent} ${attrs.join(' ')}`;
  }

  interface Opts { params?: Record<string, string>; perms?: string[]; open?: (root: HTMLElement) => void; tweak?: (a: ReturnType<typeof fakeApi>) => void }

  async function render(lang: 'ar' | 'en', cmp: any, url: string, { params, perms = WRITE, open, tweak }: Opts = {}) {
    TestBed.resetTestingModule();
    const api = fakeApi();
    tweak?.(api);
    api.acceptances.and.returnValue(of(PAGE({
      items: [{ riderId: 'r', riderName: null, acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'ios', appVersion: '3.2.0', ipAddress: null }],
      totalCount: 21, totalPages: 2,
    })));
    const ctx = baseProviders(api, perms, url);
    TestBed.configureTestingModule({
      imports: [cmp, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [...ctx.providers, ...(params ? [{ provide: ActivatedRoute, useValue: route(params) }] : [])],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation(lang, files[lang]);
    t.use(lang);
    const fixture = TestBed.createComponent(cmp);
    fixture.detectChanges();
    open?.(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  for (const lang of ['ar', 'en'] as const) {
    it(`/${lang}: no raw key on any rider terms screen`, async () => {
      const screens: [string, HTMLElement][] = [
        ['overview', await render(lang, RideRiderTermsComponent, BASE)],
        ['overview, nothing written', await render(lang, RideRiderTermsComponent, BASE, { tweak: (a) => a.list.and.returnValue(of([])) })],
        ['draft editor + preview', await render(lang, RideRiderTermsEditorComponent, `${BASE}/3`, { params: { version: '3' } })],
        ['changes against the published version', await render(lang, RideRiderTermsEditorComponent, `${BASE}/3`, {
          params: { version: '3' },
          open: (r) => r.querySelector<HTMLButtonElement>('.rrt-compare-link')!.click(),
        })],
        ['published version', await render(lang, RideRiderTermsEditorComponent, `${BASE}/2`, { params: { version: '2' } })],
        ['new draft', await render(lang, RideRiderTermsEditorComponent, `${BASE}/new`, { params: {}, tweak: (a) => a.list.and.returnValue(of([summary(2)])) })],
        ['new draft blocked (one at a time)', await render(lang, RideRiderTermsEditorComponent, `${BASE}/new`, { params: {} })],
        ['new draft without permission', await render(lang, RideRiderTermsEditorComponent, `${BASE}/new`, { params: {}, perms: READ })],
        ['not found', await render(lang, RideRiderTermsEditorComponent, `${BASE}/9`, { params: { version: '9' } })],
        ['acceptances', await render(lang, RideRiderTermsAcceptancesComponent, `${BASE}/2/acceptances`, { params: { version: '2' } })],
        ['publish dialog', await render(lang, RideRiderTermsComponent, BASE, {
          open: (r) => r.querySelector<HTMLButtonElement>('.rrt-row .rrt-publish-btn')!.click(),
        })],
      ];
      for (const [name, root] of screens) {
        expect(shown(root)).withContext(`${lang} ${name}`).not.toMatch(/d3\.ride\.[A-Za-z]/);
      }
    });
  }
});

// ── Sidebar ───────────────────────────────────────────────────────────────────

describe('withRideRiderTerms (TAS-3815)', () => {
  const tripsGroup = { key: 'ride-operations', title: 'التشغيل', order: 10, platform: 'ride' as const };
  const ride = (key: string, link: string, group: NavItem['group'] = tripsGroup): NavItem => ({ id: key, key, title: key, link, group, platform: 'ride' });
  const base = (): NavItem[] => [
    ride('ride-dashboard', '/d3/ride/dashboard', null),
    ride('ride-trips', '/d3/ride/trips'),
    ride('ride-live-drivers', '/d3/ride/operations-map'),
    ride('ride-drivers', '/d3/ride/captains', { key: 'ride-captains', title: 'الكباتن', order: 20, platform: 'ride' }),
  ];

  it('adds the rider terms right after the trips, in their section, once', () => {
    const items = withRideRiderTerms(base());
    expect(items.map((i) => i.key)).toEqual(['ride-dashboard', 'ride-trips', 'ride-rider-terms', 'ride-live-drivers', 'ride-drivers']);
    expect(items[2]).toEqual(jasmine.objectContaining({
      link: '/d3/ride/rider-terms', translationKey: 'd3.ride.nav.pages.rider-terms', title: '', platform: 'ride', id: 'ride-trips:rider-terms',
    }));
    expect(items[2].group).toBe(tripsGroup);
    expect(withRideRiderTerms(items)).toBe(items);
  });

  it('adds nothing without a trips entry (no RideTrips.View)', () => {
    const items = base().filter((i) => i.key !== 'ride-trips');
    expect(withRideRiderTerms(items)).toBe(items);
  });

  it('leaves the captain terms entry where it was', () => {
    const items = withRideRiderTerms(withRideDriverTerms(base()));
    expect(items.map((i) => i.key)).toEqual(['ride-dashboard', 'ride-trips', 'ride-rider-terms', 'ride-live-drivers', 'ride-drivers', 'ride-driver-terms']);
  });
});
