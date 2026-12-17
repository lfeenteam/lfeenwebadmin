import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { CoreService } from 'src/app/services/core.service';
import { UnitsService } from './units.service';
import { UnitApiItem } from '../interfaces/unit-card.model';

/**
 * BUG-3915: the units list is paged by units, so a building's header used to count only its
 * units on the loaded page ("13" for a building with 26). The header now shows the building's
 * real total for the current tab and filters.
 */
describe('UnitsService building totals (BUG-3915)', () => {
  let service: UnitsService;
  let http: HttpTestingController;

  const unit = (unitId: number, propertyId: number, reviewStatus: UnitApiItem['reviewStatus'] = 3): UnitApiItem => ({
    unitId,
    externalId: `u${unitId}`,
    name: `Unit ${unitId}`,
    description: null,
    propertyId,
    propertyName: `Building ${propertyId}`,
    propertyAdminReviewStatus: 'Approved',
    accountId: 'acc-1',
    accountName: 'Account',
    accountLogoUrl: null,
    accountAdminReviewStatus: 'Approved',
    unitTypeName: 'Apartment',
    floorNumber: 1,
    apartmentNumberInFloor: unitId,
    mainPhotoUrl: null,
    maxGuests: 2,
    district: null,
    hasLock: false,
    reviewStatus,
    basicDataDecision: '',
    photosDecision: '',
    termsDecision: '',
    pricingDecision: '',
    accessDecision: '',
    cancellationPolicyDecision: '',
    depositDecision: '',
    servicesDecision: '',
    licenseDecision: '',
    completedSections: 0,
    createdAt: '2026-01-01T00:00:00',
    updatedAt: '2026-01-01T00:00:00',
  });

  const page = (data: UnitApiItem[], totalCount = 60) =>
    ({ data, totalCount, page: 1, totalPages: 3, nextpage: 2, stats: null });

  const params = (r: TestRequest) => new URL(r.request.urlWithParams, 'http://x').searchParams;
  const isList = (url: string) => url.includes('/api/units?') && url.includes('pageSize=20');
  const isCount = (url: string) => url.includes('/api/units?') && url.includes('propertyId=') && url.includes('pageSize=1');

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }) } },
      ],
    });
    service = TestBed.inject(UnitsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  /** Runs resource effects and lets their (promise-based) values land. */
  function settle(): void {
    TestBed.flushEffects();
    flushMicrotasks();
    TestBed.flushEffects();
  }

  function flushStats(): void {
    http.match(r => r.url.includes('/api/units?') && r.url.includes('pageSize=1') && !r.url.includes('propertyId='))
      .forEach(r => r.flush(page([], 0)));
  }

  function openTab(tab: Parameters<UnitsService['setTab']>[0], data: UnitApiItem[]): void {
    service.setTab(tab);
    settle();
    flushStats();
    http.expectOne(r => isList(r.urlWithParams)).flush(page(data));
    settle();
  }

  const headerCount = (propertyId: number) =>
    service.paginatedBuildings().find(b => b.id === String(propertyId))?.unitsCount;
  const headerState = (propertyId: number) =>
    service.paginatedBuildings().find(b => b.id === String(propertyId))?.unitsCountState;

  it('shows each building\'s real total in the published tab, not its units on this page', fakeAsync(() => {
    // Page: 13 units of building 4054 and 7 of building 4053 (20 in all).
    const data = [
      ...Array.from({ length: 13 }, (_, i) => unit(i + 1, 4054)),
      ...Array.from({ length: 7 }, (_, i) => unit(100 + i, 4053)),
    ];
    openTab('published', data);

    // BUG-4297: before the totals arrive, the page count isn't presented as the total.
    expect(headerState(4054)).toBe('loading');
    expect(headerState(4053)).toBe('loading');

    const counts = http.match(r => isCount(r.urlWithParams));
    expect(counts.length).toBe(2);
    for (const r of counts) {
      expect(params(r).get('status')).toBe('3');
      expect(params(r).get('pageSize')).toBe('1');
    }
    counts.find(r => params(r).get('propertyId') === '4054')!.flush(page([], 26));
    counts.find(r => params(r).get('propertyId') === '4053')!.flush(page([], 14));
    settle();

    expect(headerCount(4054)).toBe(26);
    expect(headerCount(4053)).toBe(14);
    expect(headerState(4054)).toBeUndefined();
    expect(headerState(4053)).toBeUndefined();
    // The raw grouping (used by the unit review screens) is unchanged.
    expect(service.buildingsWithUnitsSignal().find(b => b.id === '4054')!.unitsCount).toBe(13);
  }));

  it('passes the applied search and account filter to the count, so it matches the filtered list', fakeAsync(() => {
    service.setAccountFilter('acc-1');
    openTab('published', [unit(1, 10)]);
    const r = http.expectOne(req => isCount(req.urlWithParams));
    expect(params(r).get('accountId')).toBe('acc-1');
    expect(params(r).get('propertyId')).toBe('10');
    r.flush(page([], 4));
    settle();
    expect(headerCount(10)).toBe(4);
  }));

  it('marks only the building whose count request fails as unavailable, without breaking the others (BUG-4297)', fakeAsync(() => {
    openTab('published', [unit(1, 1), unit(2, 1), unit(3, 2)]);
    const counts = http.match(r => isCount(r.urlWithParams));
    counts.find(r => params(r).get('propertyId') === '1')!.flush(null, { status: 500, statusText: 'Error' });
    counts.find(r => params(r).get('propertyId') === '2')!.flush(page([], 9));
    settle();

    expect(headerState(1)).toBe('unavailable');
    expect(headerState(2)).toBeUndefined();
    expect(headerCount(2)).toBe(9);
  }));

  it('marks a building unavailable when the count response has no totalCount (BUG-4297)', fakeAsync(() => {
    openTab('published', [unit(1, 1)]);
    http.expectOne(r => isCount(r.urlWithParams)).flush({ data: [] });
    settle();
    expect(headerState(1)).toBe('unavailable');
  }));

  it('does not show the previous tab\'s totals while the new tab\'s totals load (BUG-4297)', fakeAsync(() => {
    openTab('published', [unit(1, 1)]);
    http.expectOne(r => isCount(r.urlWithParams)).flush(page([], 7));
    settle();
    expect(headerCount(1)).toBe(7);

    openTab('rejected', [unit(2, 1, 4)]);
    expect(headerState(1)).toBe('loading');
    const r = http.expectOne(req => isCount(req.urlWithParams));
    r.flush(page([], 2));
    settle();
    expect(headerState(1)).toBeUndefined();
    expect(headerCount(1)).toBe(2);
  }));

  it('never shows fewer than the units actually on the page', fakeAsync(() => {
    openTab('published', [unit(1, 5), unit(2, 5), unit(3, 5)]);
    http.expectOne(r => isCount(r.urlWithParams)).flush(page([], 1));
    settle();
    expect(headerCount(5)).toBe(3);
  }));

  it('uses status=Banned for the banned tab', fakeAsync(() => {
    openTab('banned', [unit(1, 7, 'Banned')]);
    const r = http.expectOne(req => isCount(req.urlWithParams));
    expect(params(r).get('status')).toBe('Banned');
    r.flush(page([], 3));
    settle();
    expect(headerCount(7)).toBe(3);
  }));

  it('sends no count requests on the pending-changes tab (it already loads every unit)', fakeAsync(() => {
    service.setTab('pendingChanges');
    settle();
    flushStats();
    // One request per status (5 and 6), each a single page.
    http.match(r => isList(r.urlWithParams)).forEach(r => r.flush({ ...page([unit(1, 3, 5)]), nextpage: null }));
    settle();

    expect(http.match(r => isCount(r.urlWithParams)).length).toBe(0);
    expect(headerCount(3)).toBeGreaterThan(0);
    // No count is pending there, so the header is never stuck on "loading".
    expect(headerState(3)).toBeUndefined();
  }));
});
