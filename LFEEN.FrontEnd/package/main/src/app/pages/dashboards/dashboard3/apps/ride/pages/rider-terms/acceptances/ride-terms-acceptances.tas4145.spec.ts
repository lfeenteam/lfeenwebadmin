import { HttpErrorResponse, HttpParams, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { RideDriverTermsAcceptancesPage, RideDriverTermsDetail, RideDriverTermsPendingPage } from '../../../interfaces/ride-driver-terms.model';
import { RideRiderTermsAcceptancesPage, RideRiderTermsDetail } from '../../../interfaces/ride-rider-terms.model';
import { RideDriverTermsApi, RideDriverTermsHttpService } from '../../../services/ride-driver-terms.service';
import { RideRiderTermsApi, RideRiderTermsHttpService } from '../../../services/ride-rider-terms.service';
import { parseRideDriverTermsError } from '../../../utils/ride-driver-terms-errors';
import { toDriverTermsPendingPage } from '../../../utils/ride-driver-terms-normalize';
import { parseRideRiderTermsError } from '../../../utils/ride-rider-terms-errors';
import { readTermsPlatform, readTermsSearch, termsFileName, withTermsFilter } from '../../../utils/ride-terms-filters';
import { RideDriverTermsAcceptancesComponent } from '../../driver-terms/acceptances/ride-driver-terms-acceptances.component';
import { RideRiderTermsAcceptancesComponent } from './ride-rider-terms-acceptances.component';

/**
 * TAS-4145: search, platform filter and CSV export on both acceptances pages, and the captains'
 * "not accepted yet" tab. The pages' older behaviour is covered by their own specs (unchanged).
 */

const RIDER_BASE = '/ar/d3/ride/rider-terms';
const CAPTAIN_BASE = '/ar/d3/ride/captain-terms';

function riderDetail(version: number, over: Partial<RideRiderTermsDetail> = {}): RideRiderTermsDetail {
  return {
    version, titleAr: `شروط ${version}`, titleEn: `Terms ${version}`, isPublished: true, publishedAtUtc: '2026-12-27T08:17:00Z',
    acceptedCount: 10, bodyAr: 'نص', bodyEn: 'Text', createdBy: 'Admin', createdAtUtc: '2026-12-26T09:00:00Z', ...over,
  };
}

function captainDetail(version: number, over: Partial<RideDriverTermsDetail> = {}): RideDriverTermsDetail {
  return { ...riderDetail(version), ...over } as RideDriverTermsDetail;
}

const RIDER_PAGE = (over: Partial<RideRiderTermsAcceptancesPage> = {}): RideRiderTermsAcceptancesPage => ({
  items: [], totalCount: 0, pageNumber: 1, pageSize: 20, totalPages: 1, ...over,
});

const CAPTAIN_PAGE = (over: Partial<RideDriverTermsAcceptancesPage> = {}): RideDriverTermsAcceptancesPage => ({
  items: [], totalCount: 0, pageNumber: 1, pageSize: 20, totalPages: 1, approvedDriversCount: 0, notAcceptedCount: 0, ...over,
});

const PENDING_PAGE = (over: Partial<RideDriverTermsPendingPage> = {}): RideDriverTermsPendingPage => ({
  items: [], totalCount: 0, pageNumber: 1, pageSize: 20, totalPages: 1, ...over,
});

const filterInvalid = (code: string) => new HttpErrorResponse({ status: 400, error: { errorCode: code, message: 'search too long' } });

function route(params: Record<string, string>, query: Record<string, string> = {}) {
  const p = convertToParamMap(params);
  const q = convertToParamMap(query);
  return { snapshot: { paramMap: p, queryParamMap: q }, paramMap: new BehaviorSubject(p), queryParamMap: new BehaviorSubject(q) };
}

function fakeRouter(url: string) {
  return {
    url,
    navigateByUrl: jasmine.createSpy('navigateByUrl').and.returnValue(Promise.resolve(true)),
    navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)),
  };
}

const CSV = () => of({ blob: new Blob(['id,name'], { type: 'text/csv' }), fileName: 'acceptances.csv' });

// ── Shared helpers ────────────────────────────────────────────────────────────

describe('Terms acceptances filter (TAS-4145)', () => {
  it('an empty filter sends nothing; a search is trimmed and cut to 100; an unknown platform is dropped', () => {
    const base = new HttpParams().set('pageNumber', '1');
    expect(withTermsFilter(base, undefined).keys()).toEqual(['pageNumber']);
    expect(withTermsFilter(base, { search: '   ', platform: null }).keys()).toEqual(['pageNumber']);
    const p = withTermsFilter(base, { search: '  سارة  ', platform: 'unknown' });
    expect(p.get('search')).toBe('سارة');
    expect(p.get('platform')).toBe('unknown');
    expect(readTermsSearch('x'.repeat(150)).length).toBe(100);
    expect(readTermsPlatform('IOS')).toBe('ios');
    expect(readTermsPlatform('windows')).toBeNull();
  });

  it('the export file name: filename* first, then filename, then ours', () => {
    expect(termsFileName("attachment; filename*=UTF-8''%D9%85%D9%88%D8%A7%D9%81%D9%82%D8%A7%D8%AA.csv", 'x.csv')).toBe('موافقات.csv');
    expect(termsFileName('attachment; filename="rider-terms-v2.csv"', 'x.csv')).toBe('rider-terms-v2.csv');
    expect(termsFileName(null, 'x.csv')).toBe('x.csv');
  });

  it('…_ACCEPTANCES_FILTER_INVALID is a filter error (by the search), not a page blocker', () => {
    expect(parseRideRiderTermsError(filterInvalid('RIDER_TERMS_ACCEPTANCES_FILTER_INVALID')).target).toBe('filter');
    expect(parseRideDriverTermsError(filterInvalid('DRIVER_TERMS_ACCEPTANCES_FILTER_INVALID')).target).toBe('filter');
  });

  it('reads the "not accepted" page: phone (or mobile), rows without a driverId dropped', () => {
    const p = toDriverTermsPendingPage({
      items: [{ driverId: 'd-1', userId: 'u-1', driverName: 'خالد', phone: '+966500000001' }, { driverName: 'بلا معرّف' }, { driverId: 'd-2', mobile: '0500' }],
      totalCount: 6, totalPages: 1,
    }, { pageNumber: 1, pageSize: 20 });
    expect(p.items.map((i) => i.driverId)).toEqual(['d-1', 'd-2']);
    expect(p.items[0].phone).toBe('+966500000001');
    expect(p.items[1].phone).toBe('0500');
    expect(p.totalCount).toBe(6);
  });
});

// ── The relay calls ───────────────────────────────────────────────────────────

describe('Terms acceptances relay calls (TAS-4145)', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), RideRiderTermsHttpService, RideDriverTermsHttpService],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('rider: no filter → only the page (as before); a filter adds search / platform', () => {
    const svc = TestBed.inject(RideRiderTermsHttpService);
    svc.acceptances(2, 1, 20).subscribe();
    const plain = http.expectOne((r) => r.url.endsWith('/rider-terms/2/acceptances'));
    expect(plain.request.params.keys().sort()).toEqual(['pageNumber', 'pageSize']);
    plain.flush({ items: [] });

    svc.acceptances(2, 1, 20, { search: 'سارة', platform: 'android' }).subscribe();
    const req = http.expectOne((r) => r.url.endsWith('/rider-terms/2/acceptances'));
    expect(req.request.params.get('search')).toBe('سارة');
    expect(req.request.params.get('platform')).toBe('android');
    req.flush({ items: [] });
  });

  it('rider export: …/acceptances/export with the filter, as a file; our name when the header is hidden', () => {
    let name = '';
    TestBed.inject(RideRiderTermsHttpService).exportAcceptances(2, { platform: 'ios' }).subscribe((f) => (name = f.fileName));
    const req = http.expectOne((r) => r.url.endsWith('/rider-terms/2/acceptances/export'));
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('platform')).toBe('ios');
    expect(req.request.params.has('search')).toBeFalse();
    req.flush(new Blob(['x']));
    expect(name).toBe('rider-terms-v2-acceptances.csv');
  });

  it('captain: acceptances export, the "not accepted" list (search only) and its export', () => {
    const svc = TestBed.inject(RideDriverTermsHttpService);
    svc.exportAcceptances(3, { search: 'ABC 123' }).subscribe();
    const exp = http.expectOne((r) => r.url.endsWith('/driver-terms/3/acceptances/export'));
    expect(exp.request.params.get('search')).toBe('ABC 123');
    exp.flush(new Blob(['x']));

    svc.notAccepted(3, 2, 20, '0500').subscribe();
    const list = http.expectOne((r) => r.url.endsWith('/driver-terms/3/not-accepted'));
    expect(list.request.params.get('pageNumber')).toBe('2');
    expect(list.request.params.get('search')).toBe('0500');
    expect(list.request.params.has('platform')).toBeFalse();
    list.flush({ items: [] });

    let name = '';
    svc.exportNotAccepted(3, null).subscribe((f) => (name = f.fileName));
    const pexp = http.expectOne((r) => r.url.endsWith('/driver-terms/3/not-accepted/export'));
    expect(pexp.request.params.keys()).toEqual([]);
    pexp.flush(new Blob(['x']));
    expect(name).toBe('captain-terms-v3-not-accepted.csv');
  });
});

// ── Rider page ────────────────────────────────────────────────────────────────

describe('RideRiderTermsAcceptancesComponent: search, platform, export (TAS-4145)', () => {
  let fixture: ComponentFixture<RideRiderTermsAcceptancesComponent>;
  let api: any;
  let router: ReturnType<typeof fakeRouter>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(query: Record<string, string> = {}, tweak?: (a: any) => void, version = '2') {
    api = {
      list: jasmine.createSpy('list').and.returnValue(of([])),
      get: jasmine.createSpy('get').and.callFake((v: number) => of(riderDetail(v, v === 3 ? { isPublished: false, publishedAtUtc: null } : {}))),
      acceptances: jasmine.createSpy('acceptances').and.callFake((_v: number, _p: number, size: number) =>
        of(size === 1 ? RIDER_PAGE({ totalCount: 1284 }) : RIDER_PAGE({
          items: [{ riderId: 'r-1', riderName: 'سارة العتيبي', acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'android', appVersion: null, ipAddress: null }],
          totalCount: 1, totalPages: 1,
        }))),
      exportAcceptances: jasmine.createSpy('exportAcceptances').and.callFake(CSV),
    };
    tweak?.(api);
    router = fakeRouter(`${RIDER_BASE}/${version}/acceptances`);
    TestBed.configureTestingModule({
      imports: [RideRiderTermsAcceptancesComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideRiderTermsApi, useValue: api },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: route({ version }, query) },
      ],
    });
    fixture = TestBed.createComponent(RideRiderTermsAcceptancesComponent);
    fixture.detectChanges();
  }

  it('no filter: the request is exactly the old one, and no extra ask for the count', () => {
    setup();
    expect(api.acceptances).toHaveBeenCalledOnceWith(2, 1, 20);
    expect(el().querySelector('.rdt-filters')).not.toBeNull();
    expect(el().querySelector('.rdt-export-btn')).not.toBeNull();
  });

  it('a filtered link: sends the filter, keeps the version total on top, the list count follows the filter', async () => {
    setup({ q: ' سارة ', platform: 'android' });
    await fixture.whenStable(); // ngModel writes the box's value asynchronously
    fixture.detectChanges();
    expect(api.acceptances).toHaveBeenCalledWith(2, 1, 20, { search: 'سارة', platform: 'android' });
    expect(api.acceptances).toHaveBeenCalledWith(2, 1, 1);
    expect(el().querySelector('.rrt-acc-total')!.getAttribute('aria-label')).toBe('1284');
    expect(el().querySelector('.rs-card-head .rs-count')!.textContent!.trim()).toBe('1');
    expect(el().querySelector('.rdt-seg-btn[data-platform="android"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(el().querySelector<HTMLInputElement>('.rdt-search input')!.value).toBe('سارة');
  });

  it('an edited link with an unknown platform never reaches the relay', () => {
    setup({ platform: 'windows' });
    expect(api.acceptances).toHaveBeenCalledOnceWith(2, 1, 20);
  });

  it('Enter in the search box puts ?q= in the link and goes back to page 1', async () => {
    setup({ page: '3' });
    await fixture.whenStable();
    const input = el().querySelector<HTMLInputElement>('.rdt-search input')!;
    input.value = '  نورة ';
    input.dispatchEvent(new Event('input'));
    expect(fixture.componentInstance.searchText).toBe('  نورة ');
    el().querySelector<HTMLFormElement>('.rdt-search')!.dispatchEvent(new Event('submit'));
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { q: 'نورة', platform: null, page: null } }));
  });

  it('a platform button filters; "All" clears it', () => {
    setup({ platform: 'ios' });
    el().querySelector<HTMLButtonElement>('.rdt-seg-btn[data-platform="unknown"]')!.click();
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { q: null, platform: 'unknown', page: null } }));
    el().querySelector<HTMLButtonElement>('.rdt-seg-btn:not([data-platform])')!.click();
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { q: null, platform: null, page: null } }));
  });

  it('nothing matches: "no matching acceptances" with a way back, not "nobody accepted yet"', () => {
    setup({ q: 'zzz' }, (a) => a.acceptances.and.callFake((_v: number, _p: number, size: number) => of(RIDER_PAGE({ totalCount: size === 1 ? 50 : 0 }))));
    expect(el().querySelector('.rdt-no-match')).not.toBeNull();
    expect(el().querySelector('.rrt-acc-empty')).toBeNull();
    el().querySelector<HTMLButtonElement>('.rdt-clear-filters')!.click();
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { q: null, platform: null, page: null } }));
  });

  it('export sends the current filter and hands the file to the browser', () => {
    setup({ platform: 'android' });
    spyOn(URL, 'createObjectURL').and.returnValue('blob:x');
    spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    el().querySelector<HTMLButtonElement>('.rdt-export-btn')!.click();
    expect(api.exportAcceptances).toHaveBeenCalledWith(2, { search: '', platform: 'android' });
    expect(click).toHaveBeenCalled();
  });

  it('export without a filter sends none (the whole version)', () => {
    setup();
    spyOn(URL, 'createObjectURL').and.returnValue('blob:x');
    spyOn(HTMLAnchorElement.prototype, 'click');
    el().querySelector<HTMLButtonElement>('.rdt-export-btn')!.click();
    expect(api.exportAcceptances).toHaveBeenCalledWith(2, undefined);
  });

  it('an export error shows above the page; the list stays', async () => {
    setup({}, (a) => a.exportAcceptances.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    el().querySelector<HTMLButtonElement>('.rdt-export-btn')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el().querySelector('.rdt-export-error')!.textContent).toContain('d3.ride.riderTerms.errors.forbidden');
    expect(el().querySelector('.rrt-acc-row')).not.toBeNull();
  });

  it('a refused filter never blocks the page: the message stays by the search and the filter is dropped', () => {
    let calls = 0;
    setup({}, (a) => a.acceptances.and.callFake(() => (++calls === 2 ? throwError(() => filterInvalid('RIDER_TERMS_ACCEPTANCES_FILTER_INVALID')) : of(RIDER_PAGE({ totalCount: 3 })))));
    fixture.componentInstance.search.set('x');
    fixture.componentInstance.load();
    fixture.detectChanges();
    expect(fixture.componentInstance.status()).toBe('ready');
    expect(el().querySelector('.rd-blocker')).toBeNull();
    expect(el().querySelector('.rdt-filter-error')!.textContent).toContain('search too long');
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { q: null, platform: null, page: null } }));
  });

  it('a draft has no filters and no export', () => {
    setup({}, undefined, '3');
    expect(el().querySelector('.rdt-filters')).toBeNull();
    expect(el().querySelector('.rdt-export-btn')).toBeNull();
  });
});

// ── Captain page ──────────────────────────────────────────────────────────────

describe('RideDriverTermsAcceptancesComponent: search, platform, export, "not accepted" (TAS-4145)', () => {
  let fixture: ComponentFixture<RideDriverTermsAcceptancesComponent>;
  let api: any;
  let router: ReturnType<typeof fakeRouter>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(query: Record<string, string> = {}, tweak?: (a: any) => void, version = '2') {
    api = {
      list: jasmine.createSpy('list').and.returnValue(of([])),
      get: jasmine.createSpy('get').and.callFake((v: number) => of(captainDetail(v, v === 3 ? { isPublished: false, publishedAtUtc: null } : {}))),
      acceptances: jasmine.createSpy('acceptances').and.callFake((_v: number, _p: number, size: number) =>
        of(size === 1 ? CAPTAIN_PAGE({ totalCount: 44, approvedDriversCount: 50, notAcceptedCount: 6 }) : CAPTAIN_PAGE({
          items: [{ driverId: 'd-1', driverName: 'خالد', acceptedAtUtc: '2026-12-27T11:41:00Z', platform: 'ios', appVersion: null, ipAddress: null }],
          totalCount: 44, approvedDriversCount: 50, notAcceptedCount: 6,
        }))),
      notAccepted: jasmine.createSpy('notAccepted').and.returnValue(of(PENDING_PAGE({
        items: [{ driverId: 'd-9', userId: 'u-9', driverName: 'فهد', phone: '+966500000009' }],
        totalCount: 6,
      }))),
      exportAcceptances: jasmine.createSpy('exportAcceptances').and.callFake(CSV),
      exportNotAccepted: jasmine.createSpy('exportNotAccepted').and.callFake(CSV),
    };
    tweak?.(api);
    router = fakeRouter(`${CAPTAIN_BASE}/${version}/acceptances`);
    TestBed.configureTestingModule({
      imports: [RideDriverTermsAcceptancesComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideDriverTermsApi, useValue: api },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: route({ version }, query) },
      ],
    });
    fixture = TestBed.createComponent(RideDriverTermsAcceptancesComponent);
    fixture.detectChanges();
  }

  it('no filter, first tab: the old request only; two tabs with their counts', () => {
    setup();
    expect(api.acceptances).toHaveBeenCalledOnceWith(2, 1, 20);
    expect(api.notAccepted).not.toHaveBeenCalled();
    expect(el().querySelector('.rdt-tab-accepted')!.getAttribute('aria-selected')).toBe('true');
    expect(el().querySelector('.rdt-tab-pending .rs-count')!.textContent!.trim()).toBe('6');
  });

  it('a search by plate / mobile with a platform: sent to the relay; the numbers on top stay the version\'s', () => {
    setup({ q: 'ABC 123', platform: 'ios' }, (a) => a.acceptances.and.callFake((_v: number, _p: number, size: number) =>
      of(size === 1 ? CAPTAIN_PAGE({ totalCount: 44, approvedDriversCount: 50, notAcceptedCount: 6 }) : CAPTAIN_PAGE({ totalCount: 0, approvedDriversCount: 50, notAcceptedCount: 6 }))));
    expect(api.acceptances).toHaveBeenCalledWith(2, 1, 20, { search: 'ABC 123', platform: 'ios' });
    const counts = Array.from(el().querySelectorAll('.rdt-fig .rdt-count')).map((b) => b.getAttribute('aria-label'));
    expect(counts).toEqual(['6', '44', '50']);
    expect(el().querySelector('.rdt-no-match')).not.toBeNull();
  });

  it('?tab=pending: the approved captains who haven\'t accepted, with their mobile; a row opens the captain', () => {
    setup({ tab: 'pending', q: 'فهد' });
    expect(api.notAccepted).toHaveBeenCalledWith(2, 1, 20, 'فهد');
    // One small unfiltered ask for the numbers on top.
    expect(api.acceptances).toHaveBeenCalledOnceWith(2, 1, 1);
    expect(el().querySelector('.rdt-seg')).toBeNull();
    const row = el().querySelector<HTMLElement>('.rdt-pending-row')!;
    expect(row.textContent).toContain('فهد');
    expect(row.textContent).toContain('+966500000009');
    expect(el().querySelector('.rdt-tab-pending .rs-count')!.textContent!.trim()).toBe('6');
    row.click();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/ar/d3/ride/captains/d-9');
  });

  it('switching tabs keeps the search, drops the platform and the page', () => {
    setup({ q: 'x', platform: 'ios', page: '2' });
    el().querySelector<HTMLButtonElement>('.rdt-tab-pending')!.click();
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { tab: 'pending', platform: null, page: null } }));
  });

  it('nobody left to accept: the pending tab says so', () => {
    setup({ tab: 'pending' }, (a) => a.notAccepted.and.returnValue(of(PENDING_PAGE())));
    expect(el().querySelector('.rdt-pending-empty')).not.toBeNull();
  });

  it('export follows the tab: acceptances (with the filter) or "not accepted" (with the search)', () => {
    spyOn(URL, 'createObjectURL').and.returnValue('blob:x');
    spyOn(HTMLAnchorElement.prototype, 'click');
    setup({ platform: 'unknown' });
    el().querySelector<HTMLButtonElement>('.rdt-export-btn')!.click();
    expect(api.exportAcceptances).toHaveBeenCalledWith(2, { search: '', platform: 'unknown' });
    TestBed.resetTestingModule();
    setup({ tab: 'pending', q: '0500' });
    el().querySelector<HTMLButtonElement>('.rdt-export-btn')!.click();
    expect(api.exportNotAccepted).toHaveBeenCalledWith(2, '0500');
  });

  it('a draft asked for ?tab=pending goes back to the first tab', () => {
    setup({ tab: 'pending' }, undefined, '3');
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { tab: null, platform: null, page: null } }));
    expect(el().querySelector('.rdt-tabs')).toBeNull();
  });
});

// ── Real translations ─────────────────────────────────────────────────────────

describe('TAS-4145: every new key is in ar.json and en.json', () => {
  let files: Record<'ar' | 'en', object>;

  beforeAll(async () => {
    const read = async (l: string) => (await fetch(`/assets/i18n/${l}.json`)).json();
    files = { ar: await read('ar'), en: await read('en') };
  });

  function shown(root: HTMLElement): string {
    const attrs = Array.from(root.querySelectorAll('[aria-label],[title],[placeholder]'))
      .map((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a) ?? '').join(' '));
    return `${root.textContent} ${attrs.join(' ')}`;
  }

  async function render(lang: 'ar' | 'en', cmp: any, apiToken: any, api: any, url: string, query: Record<string, string>) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [cmp, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: apiToken, useValue: api },
        { provide: Router, useValue: fakeRouter(url) },
        { provide: ActivatedRoute, useValue: route({ version: '2' }, query) },
      ],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation(lang, files[lang]);
    t.use(lang);
    const fixture = TestBed.createComponent(cmp);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  for (const lang of ['ar', 'en'] as const) {
    it(`/${lang}: no raw key with the filters, nothing matching, and the "not accepted" tab`, async () => {
      const riderApi = {
        list: () => of([]), get: (v: number) => of(riderDetail(v)),
        acceptances: () => of(RIDER_PAGE()), exportAcceptances: CSV,
      };
      const captainApi = {
        list: () => of([]), get: (v: number) => of(captainDetail(v)),
        acceptances: () => of(CAPTAIN_PAGE({ totalCount: 3, approvedDriversCount: 4, notAcceptedCount: 1 })),
        notAccepted: () => of(PENDING_PAGE({ items: [{ driverId: 'd', userId: null, driverName: null, phone: null }], totalCount: 1 })),
        exportAcceptances: CSV, exportNotAccepted: CSV,
      };
      const screens: [string, HTMLElement][] = [
        ['rider, nothing matches', await render(lang, RideRiderTermsAcceptancesComponent, RideRiderTermsApi, riderApi, `${RIDER_BASE}/2/acceptances`, { q: 'x', platform: 'unknown' })],
        ['captain, nothing matches', await render(lang, RideDriverTermsAcceptancesComponent, RideDriverTermsApi, { ...captainApi, acceptances: () => of(CAPTAIN_PAGE()) }, `${CAPTAIN_BASE}/2/acceptances`, { q: 'x' })],
        ['captain, not accepted', await render(lang, RideDriverTermsAcceptancesComponent, RideDriverTermsApi, captainApi, `${CAPTAIN_BASE}/2/acceptances`, { tab: 'pending' })],
        ['captain, not accepted, empty', await render(lang, RideDriverTermsAcceptancesComponent, RideDriverTermsApi, { ...captainApi, notAccepted: () => of(PENDING_PAGE()) }, `${CAPTAIN_BASE}/2/acceptances`, { tab: 'pending' })],
      ];
      for (const [name, root] of screens) {
        expect(shown(root)).withContext(`${lang} ${name}`).not.toMatch(/d3\.ride\.[A-Za-z]/);
      }
    });
  }
});
