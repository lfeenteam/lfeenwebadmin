import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { CoreService } from 'src/app/services/core.service';
import { UnitsService } from './units.service';
import { BuildingReviewService, buildingOccupancy } from './building-review.service';
import { sortByOccupancy } from '../utils/occupancy-sort.util';
import { UnitApiItem } from '../interfaces/unit-card.model';
import { PropertyApiItem } from '../interfaces/building-card.model';

/**
 * BUG-3913: "highest occupancy" used to re-sort only the page on screen (units by capacity,
 * buildings by a unit count) while the request stayed "newest". It's now ordered by the API
 * (`sortBy=occupancy`) across every page; newest / oldest send exactly what they did before.
 */
describe('Highest-occupancy sort (BUG-3913)', () => {
  let http: HttpTestingController;

  const params = (r: TestRequest) => new URL(r.request.urlWithParams, 'http://x').searchParams;
  /** Runs resource effects and lets their (promise-based) values land. */
  function settle(): void {
    TestBed.flushEffects();
    flushMicrotasks();
    TestBed.flushEffects();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: CoreService,
          useValue: { getOptionsSignal: () => signal({ language: 'ar' }), getLanguage: () => 'ar' },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  describe('sortByOccupancy', () => {
    it('puts the highest occupancy first and keeps the server order between equal values', () => {
      const items = [
        { id: 'a', occupancyPercent: 0 },
        { id: 'b', occupancyPercent: 7.5 },
        { id: 'c', occupancyPercent: null },
        { id: 'd', occupancyPercent: 7.5 },
        { id: 'e', occupancyPercent: 16.67 },
      ];
      expect(sortByOccupancy(items).map(i => i.id)).toEqual(['e', 'b', 'd', 'a', 'c']);
      // The input isn't mutated.
      expect(items.map(i => i.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });
  });

  describe('buildingOccupancy', () => {
    it('shows the API\'s 30-day occupancyPercent — the value the sort uses', () => {
      expect(buildingOccupancy({ occupancyPercent: 7.5, occupancyCount: 1, unitCount: 4 })).toBe(7.5);
      expect(buildingOccupancy({ occupancyPercent: 0.95, occupancyCount: 0, unitCount: 7 })).toBe(0.95);
      expect(buildingOccupancy({ occupancyPercent: 16.666, occupancyCount: 0, unitCount: 1 })).toBe(16.67);
      expect(buildingOccupancy({ occupancyPercent: 0, occupancyCount: 1, unitCount: 1 })).toBe(0);
    });

    it('clamps to 0..100', () => {
      expect(buildingOccupancy({ occupancyPercent: 140, occupancyCount: 0, unitCount: 1 })).toBe(100);
      expect(buildingOccupancy({ occupancyPercent: -3, occupancyCount: 0, unitCount: 1 })).toBe(0);
    });

    it('falls back to the share of occupied units (BUG-4488) on an API without occupancyPercent', () => {
      expect(buildingOccupancy({ occupancyCount: 1, unitCount: 4 })).toBe(25);
      expect(buildingOccupancy({ occupancyPercent: null, occupancyCount: 1, unitCount: 1 })).toBe(100);
    });
  });

  describe('units list', () => {
    let service: UnitsService;

    const unit = (unitId: number, propertyId: number, maxGuests: number, occupancyPercent: number, reviewStatus: UnitApiItem['reviewStatus'] = 3): UnitApiItem => ({
      unitId, externalId: `u${unitId}`, name: `Unit ${unitId}`, description: null,
      propertyId, propertyName: `Building ${propertyId}`, propertyAdminReviewStatus: 'Approved',
      accountId: 'acc-1', accountName: 'Account', accountLogoUrl: null, accountAdminReviewStatus: 'Approved',
      unitTypeName: 'Apartment', floorNumber: 1, apartmentNumberInFloor: unitId, mainPhotoUrl: null,
      maxGuests, occupancyPercent, district: null, hasLock: false, reviewStatus,
      basicDataDecision: '', photosDecision: '', termsDecision: '', pricingDecision: '', accessDecision: '',
      cancellationPolicyDecision: '', depositDecision: '', servicesDecision: '', licenseDecision: '',
      completedSections: 0, createdAt: '2026-01-01T00:00:00', updatedAt: '2026-01-01T00:00:00',
    });
    const page = (data: UnitApiItem[], nextpage: number | null = 2) =>
      ({ data, totalCount: 60, page: 1, totalPages: 3, nextpage, stats: null });
    const isList = (r: { urlWithParams: string }) =>
      r.urlWithParams.includes('/api/units?') && r.urlWithParams.includes('pageSize=20');

    beforeEach(() => {
      service = TestBed.inject(UnitsService);
    });

    /** Answers the stats and building-count side requests, which this bug doesn't touch. */
    function flushSideRequests(): void {
      http.match(r => r.urlWithParams.includes('/api/units?') && r.urlWithParams.includes('pageSize=1'))
        .forEach(r => r.flush({ ...page([]), totalCount: 0 }));
    }

    function open(tab: Parameters<UnitsService['setTab']>[0]): TestRequest[] {
      service.setTab(tab);
      settle();
      flushSideRequests();
      return http.match(isList);
    }

    it('newest: the request is unchanged (newestFirst=true, no sortBy)', fakeAsync(() => {
      const [r] = open('published');
      expect(params(r).get('newestFirst')).toBe('true');
      expect(params(r).has('sortBy')).toBeFalse();
      r.flush(page([]));
      settle();
      flushSideRequests();
    }));

    it('oldest: the request is unchanged (newestFirst=false, no sortBy)', fakeAsync(() => {
      service.setSortOrder('oldest');
      const [r] = open('published');
      expect(params(r).get('newestFirst')).toBe('false');
      expect(params(r).has('sortBy')).toBeFalse();
      r.flush(page([]));
      settle();
      flushSideRequests();
    }));

    it('highest occupancy: asks the server (sortBy=occupancy) from page 1, and on the next page too', fakeAsync(() => {
      const [first] = open('published');
      first.flush(page([]));
      settle();
      flushSideRequests();

      service.setSortOrder('highestOccupancy');
      settle();
      const r = http.expectOne(isList);
      expect(params(r).get('sortBy')).toBe('occupancy');
      expect(params(r).get('pageNumber')).toBe('1');
      expect(params(r).get('status')).toBe('3');
      r.flush(page([]));
      settle();
      flushSideRequests();

      service.goToBuildingPage(2);
      settle();
      const next = http.expectOne(isList);
      expect(params(next).get('sortBy')).toBe('occupancy');
      expect(params(next).get('pageNumber')).toBe('2');
      next.flush(page([]));
      settle();
      flushSideRequests();
    }));

    it('keeps the server\'s order — no re-sort by capacity (maxGuests)', fakeAsync(() => {
      service.setSortOrder('highestOccupancy');
      const [r] = open('published');
      // Server order: by occupancy. Capacities deliberately not in descending order.
      r.flush(page([unit(1, 10, 2, 16.67), unit(2, 20, 12, 13.33), unit(3, 10, 4, 10)]));
      settle();
      flushSideRequests();

      expect(service.rawUnits().map(u => u.unitId)).toEqual([1, 2, 3]);
      // Buildings follow their best unit; inside a building, units stay highest first.
      const buildings = service.buildingsWithUnitsSignal();
      expect(buildings.map(b => b.id)).toEqual(['10', '20']);
      expect(buildings[0].units.map(u => u.id)).toEqual(['1', '3']);
    }));

    it('pending changes: both statuses are asked by occupancy and the merged list is ordered as one', fakeAsync(() => {
      service.setSortOrder('highestOccupancy');
      const reqs = open('pendingChanges');
      expect(reqs.length).toBe(2);
      for (const r of reqs) expect(params(r).get('sortBy')).toBe('occupancy');
      reqs.find(r => params(r).get('status') === '5')!.flush(page([unit(1, 1, 2, 3.33, 5), unit(2, 1, 2, 0, 5)], null));
      reqs.find(r => params(r).get('status') === '6')!.flush(page([unit(3, 2, 2, 10, 6)], null));
      settle();
      flushSideRequests();

      expect(service.rawUnits().map(u => u.unitId)).toEqual([3, 1, 2]);
    }));

    it('pending changes with newest: the merged list keeps its order (unchanged)', fakeAsync(() => {
      const reqs = open('pendingChanges');
      for (const r of reqs) expect(params(r).has('sortBy')).toBeFalse();
      reqs.find(r => params(r).get('status') === '5')!.flush(page([unit(1, 1, 2, 0, 5)], null));
      reqs.find(r => params(r).get('status') === '6')!.flush(page([unit(3, 2, 2, 10, 6)], null));
      settle();
      flushSideRequests();

      expect(service.rawUnits().map(u => u.unitId)).toEqual([1, 3]);
    }));
  });

  describe('buildings list', () => {
    let service: BuildingReviewService;

    const property = (propertyId: number, occupancyPercent: number | undefined, reviewStatus: PropertyApiItem['reviewStatus'] = 'Approved'): PropertyApiItem => ({
      propertyId, externalId: `p${propertyId}`, name: `Building ${propertyId}`, accountId: 'acc-1', accountName: 'Account',
      businessType: '', propertyTypeName: 'Hotel', unitCount: 4, reviewStatus,
      photosSectionDecision: 'Approved' as PropertyApiItem['photosSectionDecision'],
      termsSectionDecision: 'Approved' as PropertyApiItem['termsSectionDecision'],
      licenseSectionDecision: null, completedSections: 0,
      createdAt: '2026-01-01T00:00:00', updatedAt: '2026-01-01T00:00:00', mainPhotoUrl: null,
      city: null, district: null, occupancyCount: 1, occupancyPercent, activeBookingsCount: 0, isActive: true,
    });
    const page = (data: PropertyApiItem[], nextpage: number | null = 2) =>
      ({ data, totalCount: 40, page: 1, totalPages: 3, nextpage, stats: null });
    const isList = (r: { urlWithParams: string }) => r.urlWithParams.includes('/api/properties?');

    beforeEach(() => {
      service = TestBed.inject(BuildingReviewService);
    });

    function load(): TestRequest[] {
      settle();
      return http.match(isList);
    }

    it('newest / oldest: the request is unchanged (no sortBy)', fakeAsync(() => {
      const [r] = load();
      expect(params(r).get('newestFirst')).toBe('true');
      expect(params(r).has('sortBy')).toBeFalse();
      r.flush(page([]));
      settle();

      service.setFilters({ sort: 'oldest' });
      const [o] = load();
      expect(params(o).get('newestFirst')).toBe('false');
      expect(params(o).has('sortBy')).toBeFalse();
      o.flush(page([]));
      settle();
      expect(service.newestFirst()).toBeFalse();
    }));

    it('highest occupancy: sortBy=occupancy, back on page 1, and the list stays in the server\'s order', fakeAsync(() => {
      const [first] = load();
      first.flush(page([]));
      settle();
      service.goToPage(3);
      const [p3] = load();
      p3.flush(page([]));
      settle();

      service.setFilters({ city: '', propertyTypeId: '', sort: 'occupancy' });
      expect(service.sortOrder()).toBe('occupancy');
      const [r] = load();
      expect(params(r).get('sortBy')).toBe('occupancy');
      expect(params(r).get('pageNumber')).toBe('1');
      expect(params(r).get('status')).toBe('Approved');
      r.flush(page([property(1, 7.5), property(2, 3.33), property(3, 0)]));
      settle();

      expect(service.buildings().map(b => b.id)).toEqual(['1', '2', '3']);
      expect(service.buildings().map(b => b.occupancy)).toEqual([7.5, 3.33, 0]);
    }));

    it('pending changes: both statuses asked by occupancy and ordered as one list before paging', fakeAsync(() => {
      service.setFilters({ sort: 'occupancy' });
      service.setTab('pendingChanges');
      const reqs = load();
      expect(reqs.length).toBe(2);
      for (const r of reqs) expect(params(r).get('sortBy')).toBe('occupancy');
      reqs.find(r => params(r).get('status') === 'HasPendingChanges')!.flush(page([property(1, 2.5, 'HasPendingChanges')], null));
      reqs.find(r => params(r).get('status') === 'PendingAfterRejection')!.flush(page([property(2, 9, 'PendingAfterRejection')], null));
      settle();

      expect(service.buildings().map(b => b.id)).toEqual(['2', '1']);
    }));
  });
});
