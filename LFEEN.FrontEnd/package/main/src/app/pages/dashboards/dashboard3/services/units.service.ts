import { Injectable, signal, computed, inject, ResourceStatus } from '@angular/core';
import { isForbiddenError } from '../utils/transport-error.util';
import { HttpClient } from '@angular/common/http';
import { rxResource, toObservable } from '@angular/core/rxjs-interop';
import { BehaviorSubject, EMPTY, Observable, forkJoin, of } from 'rxjs';
import { catchError, expand, map, reduce } from 'rxjs/operators';
import { AccountItem, PaginatedAccountResponse } from '../interfaces/account.model';
import { PaginatedPropertyResponse } from '../interfaces/building-card.model';
import {
  AccountReviewStatus,
  BuildingWithUnits,
  UnitCardItem,
  UnitApiItem,
  UnitApiStats,
  UnitApiDetailItem,
  UnitBasicDataResponse,
  UnitTermsResponse,
  UnitAccessResponse,
  UnitPhotosResponse,
  PaginatedUnitResponse,
  UnitStatus,
  UnitTab,
  UnitPricingResponse,
  UnitPricingCalendarResponse,
  UnitCancellationPolicyResponse,
  UnitDepositResponse,
  UnitServicesResponse,
  UnitLicenseResponse,
  UnitAutoApprovalSettings,
  UnitAutoApprovalSettingsUpdate,
} from '../interfaces/unit-card.model';
import { CoreService } from 'src/app/services/core.service';
import { environment } from 'src/environments/environment';
import { DebouncedSearch } from '../utils/debounced-search.util';
import { sortByOccupancy } from '../utils/occupancy-sort.util';

export type UnitReviewDecision = 'approved' | 'rejected';
export type UnitSortOrder = 'newest' | 'oldest' | 'highestOccupancy';

interface BuildingTotalsRequest {
  propertyIds: string[];
  status: number | string;
  search: string;
  accountId: string;
}

/** The building totals together with the request they answer, so stale totals are never shown. */
interface BuildingTotalsResult {
  request: BuildingTotalsRequest | undefined;
  totals: Map<string, number | null>;
}

export interface FilterItem {
  value: string;
  labelKey: string;
  /** Building filter only: the building's account, so a change of account can drop it (BUG-3914). */
  accountId?: string;
  /** Building filter only: shown beside the name to tell same-named buildings apart. */
  accountName?: string | null;
}

@Injectable({ providedIn: 'root' })
export class UnitsService {
  private http = inject(HttpClient);
  private coreService = inject(CoreService);
  private readonly apiUrl = `${environment.apiBaseUrl}/api/units`;
  private readonly accountsApiUrl = `${environment.apiBaseUrl}/api/accounts`;
  private readonly propertiesApiUrl = `${environment.apiBaseUrl}/api/properties`;
  private readonly defaultBuildingImage = '';

  readonly activeTab    = signal<UnitTab>('new');
  readonly accountId    = signal('');
  readonly propertyId   = signal('');
  readonly sortOrder    = signal<UnitSortOrder>('newest');
  readonly buildingsPage = signal(1);
  /** BUG-3950: the box updates at once; the list request waits for a pause in typing. */
  private readonly search = new DebouncedSearch(() => this.buildingsPage.set(1));
  readonly searchQuery  = this.search.typed;

  private readonly _unitsResource = rxResource({
    request: () => ({
      search:     this.search.applied(),
      accountId:  this.accountId(),
      propertyId: this.propertyId(),
      tab:        this.activeTab(),
      sort:       this.sortOrder(),
      page:       this.buildingsPage(),
    }),
    loader: ({ request }) => {
      const newestFirst = request.sort !== 'oldest';
      // BUG-3913: "highest occupancy" is ordered by the server across every page. Newest /
      // oldest send exactly the request they always did (no sortBy).
      const byOccupancy = request.sort === 'highestOccupancy';

      // 'draft' has no distinct backend status yet (status=0 still returns Pending-status
      // units), so per the same decision made for properties, we trust the request itself
      // and label whatever comes back as Draft rather than cross-checking reviewStatus.
      if (request.tab === 'draft') {
        return this.fetchUnitsPage({ ...request, status: 0, newestFirst, byOccupancy });
      }

      // The 'pendingChanges' tab covers two distinct statuses (HasPendingChanges and
      // PendingAfterRejection). There's no single backend query for "either of these two
      // statuses" with real pagination, so this tab still pulls everything for both statuses
      // and merges client-side — it's a much smaller dataset than the other tabs in practice.
      if (request.tab === 'pendingChanges') {
        return forkJoin([
          this.getAllUnitPages({ ...request, status: 5, newestFirst, byOccupancy }),
          this.getAllUnitPages({ ...request, status: 6, newestFirst, byOccupancy }),
        ]).pipe(
          map(([hasPendingChanges, pendingAfterRejection]) => {
            const merged = [...hasPendingChanges.data, ...pendingAfterRejection.data].filter(u =>
              this.isReviewStatus(u, 5) || this.isReviewStatus(u, 6)
            );
            return {
              ...hasPendingChanges,
              // Each list is already in occupancy order; the merged (complete) list is re-ordered
              // as one. A stable sort keeps the server's order between equal values.
              data: byOccupancy ? sortByOccupancy(merged) : merged,
              totalCount: hasPendingChanges.totalCount + pendingAfterRejection.totalCount,
            };
          })
        );
      }

      // Banned has no numeric code on our side; the backend accepts the status name directly.
      if (request.tab === 'banned') {
        return this.fetchUnitsPage({ ...request, status: 'Banned', newestFirst, byOccupancy });
      }

      const status = this.tabToStatus(request.tab)!;
      return this.fetchUnitsPage({
        ...request,
        status,
        newestFirst,
        byOccupancy,
      }).pipe(
        // Defensive: only keep units whose actual reviewStatus matches this tab, in case
        // the backend's numeric `status` filter drifts out of sync with our enum again.
        map(res => ({
          ...res,
          data: res.data.filter(u => this.isReviewStatus(u, status)),
        }))
      );
    }
  });

  private readonly _statsResource = rxResource({
    request: () => true,
    loader: () => this.http.get<PaginatedUnitResponse>(`${this.apiUrl}?pageNumber=1&pageSize=1&newestFirst=true`)
  });

  // BUG-3913: no client-side re-sort — the order is the server's (it used to re-sort only the
  // page on screen, by capacity). Grouping by building below keeps first-appearance order, so
  // under "highest occupancy" buildings follow their best unit and units stay highest-first.
  readonly rawUnits = computed(() => this._unitsResource.value()?.data ?? []);
  readonly totalCount = computed(() => this._unitsResource.value()?.totalCount ?? 0);
  readonly isLoading  = this._unitsResource.isLoading;
  /** The list request failed — pages show an error + retry instead of "no units". */
  readonly loadFailed = computed(() => this._unitsResource.status() === ResourceStatus.Error);
  /** The failed load was a 403 — show "no permission", not a connection error (BUG-2496). */
  readonly loadForbidden = computed(() => this.loadFailed() && isForbiddenError(this._unitsResource.error()));
  /** The stats request failed — metric cards show "—" instead of figures. */
  readonly statsFailed = computed(() => this._statsResource.status() === ResourceStatus.Error);
  readonly unitStats  = computed<UnitApiStats | null>(() => this._statsResource.value()?.stats ?? null);

  readonly buildingsWithUnitsSignal = computed<BuildingWithUnits[]>(() => {
    const groups = new Map<number, BuildingWithUnits>();
    for (const u of this.rawUnits()) {
      if (!groups.has(u.propertyId)) {
        groups.set(u.propertyId, {
          id:                  String(u.propertyId),
          name:                u.propertyName,
          location:            '',
          unitsCount:          0,
          image:               this.getBuildingImage(u),
          units:               [],
    needsPropertyReview: !['Approved'].includes(u.propertyAdminReviewStatus ?? ''),
          accountId:           u.accountId,
          accountName:         u.accountName,
          accountLogoUrl:      u.accountLogoUrl,
          accountStatus:       (u.accountAdminReviewStatus as AccountReviewStatus | null) ?? null,
          // A missing status (older API responses) isn't treated as blocking, unlike the property status.
          needsAccountReview:  !!u.accountAdminReviewStatus && u.accountAdminReviewStatus !== 'Approved',
        });
      }
      const g = groups.get(u.propertyId)!;
      const currentPriority = this.getImagePriority(g.image);
      const candidateImage = this.getBuildingImage(u);
      const candidatePriority = this.getImagePriority(candidateImage);
      if (candidatePriority > currentPriority) {
        g.image = candidateImage;
      }
      g.units.push(this.mapToUnitCard(u));
      g.unitsCount = g.units.length;
    }
    return Array.from(groups.values());
  });

  private getBuildingImage(unit: UnitApiItem): string {
    // The units response carries the building's photo, so no properties list is needed for it.
    return unit.propertyMainPhotoUrl
      ?? unit.mainPhotoUrl
      ?? unit.accountLogoUrl
      ?? this.defaultBuildingImage;
  }

  private getImagePriority(image: string): number {
    if (!image || image === this.defaultBuildingImage) return 0;
    if (image.includes('/account-logos/')) return 1;
    return 2;
  }

  readonly totalBuildingPages = computed(() => this._unitsResource.value()?.totalPages ?? 1);

  /**
   * BUG-3915: the list is paged by units (20 per page), so grouping them only tells how many
   * of a building's units landed on this page — the header showed e.g. "13" for a building
   * with 26. Once a page is loaded, each building on it gets its real total for the current
   * tab and filters (the same list query with `propertyId`, one-row page, `totalCount` only).
   * Requested only after the page itself has arrived, so the filters read here are the ones
   * that page was loaded with.
   */
  private readonly _buildingTotalsRequest = computed((): BuildingTotalsRequest | undefined => {
    if (!this._unitsResource.value()) return undefined;
    const tab = this.activeTab();
    // That tab already pulls every unit of both its statuses, so the page count is the total.
    if (tab === 'pendingChanges') return undefined;
    const status = tab === 'banned' ? 'Banned' : this.tabToStatus(tab);
    if (status === undefined) return undefined;
    const propertyIds = this.buildingsWithUnitsSignal().map(b => b.id);
    if (propertyIds.length === 0) return undefined;
    return {
      propertyIds,
      status,
      search:    this.search.applied(),
      accountId: this.accountId(),
    };
  });

  private readonly _buildingTotalsResource = rxResource({
    request: () => this._buildingTotalsRequest(),
    loader: ({ request }) => {
      if (!request) return of<BuildingTotalsResult>({ request, totals: new Map() });
      const { propertyIds, ...filters } = request;
      return forkJoin(
        propertyIds.map(propertyId => this.countUnitsInBuilding({ ...filters, propertyId }))
      ).pipe(
        map((counts): BuildingTotalsResult => ({
          request,
          totals: new Map(propertyIds.map((id, i) => [id, counts[i]] as const)),
        }))
      );
    },
  });

  /** One building's total in the given status and filters; null when the count couldn't be read. */
  private countUnitsInBuilding(filters: {
    propertyId: string;
    status: number | string;
    search?: string;
    accountId?: string;
  }): Observable<number | null> {
    const params = new URLSearchParams({
      pageNumber: '1',
      pageSize:   '1',
      propertyId: filters.propertyId,
      status:     String(filters.status),
    });
    if (filters.search)    params.set('search',    filters.search);
    if (filters.accountId) params.set('accountId', filters.accountId);
    return this.http.get<PaginatedUnitResponse>(`${this.apiUrl}?${params}`).pipe(
      map(res => (typeof res.totalCount === 'number' ? res.totalCount : null)),
      // A failed count keeps the page count for that building instead of failing the list.
      catchError(() => of(null))
    );
  }

  /**
   * What the units page shows: the page's buildings with their real totals (BUG-3915). The
   * number never drops below the units actually shown. When a building's total is still
   * loading, or couldn't be read, its page count is NOT shown as the total (BUG-4297):
   * `unitsCountState` tells the card to show "loading" / "unavailable" instead, and only for
   * that building. Totals left over from a previous request (another page, tab or filter)
   * are never used. `units` keeps its reference, so the unit cards don't re-render when the
   * totals land.
   */
  readonly paginatedBuildings = computed<BuildingWithUnits[]>(() => {
    const buildings = this.buildingsWithUnitsSignal();
    const request = this._buildingTotalsRequest();
    // No count needed (e.g. pending-changes loads every unit): the page count is the total.
    if (!request) return buildings;
    const result = this._buildingTotalsResource.value();
    const totals = result?.request === request ? result.totals : undefined;
    const failed = this._buildingTotalsResource.status() === ResourceStatus.Error;
    return buildings.map((b): BuildingWithUnits => {
      if (!totals || !totals.has(b.id)) {
        return { ...b, unitsCountState: failed ? 'unavailable' : 'loading' };
      }
      const total = totals.get(b.id);
      return total == null
        ? { ...b, unitsCountState: 'unavailable' }
        : { ...b, unitsCount: Math.max(total, b.units.length) };
    });
  });

  // Fetches exactly the page the backend reports (page/totalPages/nextpage passed through
  // untouched), so the UI's pagination controls drive real server-side pagination instead
  // of pulling every page up front just to slice it client-side.
  private fetchUnitsPage(filters: {
    search?: string;
    accountId?: string;
    propertyId?: string;
    status?: number | string;
    newestFirst?: boolean;
    byOccupancy?: boolean;
    page: number;
  }): Observable<PaginatedUnitResponse> {
    const params = new URLSearchParams({
      pageNumber:  String(filters.page),
      pageSize:    '20',
      newestFirst: filters.newestFirst === false ? 'false' : 'true',
    });
    if (filters.byOccupancy)         params.set('sortBy',     'occupancy');
    if (filters.search)              params.set('search',     filters.search);
    if (filters.accountId)           params.set('accountId',  filters.accountId);
    if (filters.propertyId)          params.set('propertyId', filters.propertyId);
    if (filters.status !== undefined) params.set('status',    String(filters.status));
    return this.http.get<PaginatedUnitResponse>(`${this.apiUrl}?${params}`);
  }

  /**
   * BUG-4095: how many of a building's units are waiting for review — the same query the
   * units page's "new" tab runs for that building (status 1 = Pending), so the number on the
   * "building approved" modal matches the list its button opens. Only `totalCount` is read,
   * hence a one-row page.
   */
  countPendingUnits(propertyId: string): Observable<number> {
    const params = new URLSearchParams({
      pageNumber: '1',
      pageSize:   '1',
      propertyId,
      status:     String(this.tabToStatus('new')),
    });
    return this.http.get<PaginatedUnitResponse>(`${this.apiUrl}?${params}`).pipe(
      map(res => res.totalCount ?? 0)
    );
  }

  private getAllUnitPages(filters: {
    search?: string;
    accountId?: string;
    propertyId?: string;
    status?: number | string;
    newestFirst?: boolean;
    byOccupancy?: boolean;
  }): Observable<PaginatedUnitResponse> {
    const fetchPage = (page: number): Observable<PaginatedUnitResponse> => {
      const params = new URLSearchParams({
        pageNumber:  String(page),
        pageSize:    '20',
        newestFirst: filters.newestFirst === false ? 'false' : 'true',
      });
      if (filters.byOccupancy)         params.set('sortBy',     'occupancy');
      if (filters.search)              params.set('search',     filters.search);
      if (filters.accountId)           params.set('accountId',  filters.accountId);
      if (filters.propertyId)          params.set('propertyId', filters.propertyId);
      if (filters.status !== undefined) params.set('status',    String(filters.status));
      return this.http.get<PaginatedUnitResponse>(`${this.apiUrl}?${params}`);
    };

    return fetchPage(1).pipe(
      // If a later page fails (e.g. a transient gateway error), stop paginating and
      // keep whatever pages already succeeded instead of losing the whole list.
      expand(res => res.nextpage != null ? fetchPage(res.nextpage).pipe(catchError(() => EMPTY)) : EMPTY),
      reduce((acc, res) => ({
        ...res,
        data: [...acc.data, ...res.data],
        totalPages: 1,
        page: 1,
      }))
    );
  }

  /**
   * One page of buildings for the units page's building filter, searched on the server.
   * The list of every building (2000+) is never pulled: the dropdown shows the first page and
   * typing narrows it via `search`. The caller owns the subscription (see AllUnitsComponent),
   * so leaving the page cancels any request still in flight.
   * With an account chosen, only that account's buildings are listed and searched (BUG-3914).
   */
  searchPropertiesForFilter(search: string, accountId = ''): Observable<FilterItem[]> {
    const params = new URLSearchParams({
      pageNumber:  '1',
      pageSize:    String(UnitsService.FILTER_PAGE_SIZE),
      newestFirst: 'true',
    });
    if (search)    params.set('search', search);
    if (accountId) params.set('accountId', accountId);
    return this.http.get<PaginatedPropertyResponse>(`${this.propertiesApiUrl}?${params}`).pipe(
      map(res => (res.data ?? []).map(p => ({
        value:       String(p.propertyId),
        labelKey:    p.name,
        accountId:   p.accountId,
        accountName: p.accountName,
      })))
    );
  }

  /** Same as {@link searchPropertiesForFilter}, for the account filter. */
  searchAccountsForFilter(search: string): Observable<AccountItem[]> {
    const params = new URLSearchParams({
      pageNumber:  '1',
      pageSize:    String(UnitsService.FILTER_PAGE_SIZE),
      newestFirst: 'true',
    });
    if (search) params.set('search', search);
    return this.http.get<PaginatedAccountResponse>(`${this.accountsApiUrl}?${params}`).pipe(
      map(res => res.data ?? [])
    );
  }

  /** Account filter entries, labelled in the current language (reactive when read in a computed). */
  toAccountFilterItems(accounts: AccountItem[]): FilterItem[] {
    const lang = this.coreService.getOptionsSignal()().language;
    return accounts.map(account => ({
      value: account.accountId,
      labelKey: this.getAccountDisplayName(account, lang),
    }));
  }

  private static readonly FILTER_PAGE_SIZE = 20;

  private getAccountDisplayName(account: AccountItem, lang: string): string {
    return (lang === 'ar' ? account.tradeNameAr : account.tradeNameEn)
      || account.tradeName
      || account.tradeNameAr
      || account.tradeNameEn
      || account.referenceCode;
  }

  // 0=Draft, 1=Pending, 2=UnderReview, 3=Approved, 4=Rejected, 5=HasPendingChanges, 6=PendingAfterRejection
  private tabToStatus(tab: UnitTab): number | undefined {
    switch (tab) {
      case 'draft':          return 0;
      case 'new':            return 1;
      case 'underReview':    return 2;
      case 'published':      return 3;
      case 'rejected':       return 4;
      case 'pendingChanges': return 5;
      case 'banned':         return undefined;
    }
  }

  private readonly _buildingsObs$: Observable<BuildingWithUnits[]>;

  constructor() {
    this._buildingsObs$ = toObservable(this.buildingsWithUnitsSignal);
  }

  getBuildingsWithUnits(): Observable<BuildingWithUnits[]> {
    return this._buildingsObs$;
  }

  getUnitById(unitId: string): Observable<UnitApiDetailItem> {
    return this.http.get<UnitApiDetailItem>(`${this.apiUrl}/${unitId}`);
  }

  getUnitBasicData(unitId: string): Observable<UnitBasicDataResponse> {
    return this.http.get<UnitBasicDataResponse>(`${this.apiUrl}/${unitId}/basic-data`);
  }

  getUnitTerms(unitId: string): Observable<UnitTermsResponse> {
    return this.http.get<UnitTermsResponse>(`${this.apiUrl}/${unitId}/terms`);
  }

  getUnitAccess(unitId: string): Observable<UnitAccessResponse> {
    return this.http.get<UnitAccessResponse>(`${this.apiUrl}/${unitId}/access`);
  }

  getUnitPhotos(unitId: string): Observable<UnitPhotosResponse> {
    return this.http.get<UnitPhotosResponse>(`${this.apiUrl}/${unitId}/photos`);
  }

  getUnitPricing(unitId: string): Observable<UnitPricingResponse> {
    return this.http.get<UnitPricingResponse>(`${this.apiUrl}/${unitId}/pricing`);
  }

  getUnitPricingCalendar(unitId: string, date: string): Observable<UnitPricingCalendarResponse> {
    return this.http.get<UnitPricingCalendarResponse>(
      `${this.apiUrl}/${unitId}/pricing/calendar?date=${date}`
    );
  }

  reviewUnitPricing(unitId: string, decision: 'Approved' | 'Rejected', rejectionReason: string | null): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/pricing/review`, { decision, rejectionReason });
  }

  reviewUnitBasicData(unitId: string, decision: 'Approved' | 'Rejected', rejectionReason: string | null): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/basic-data/review`, { decision, rejectionReason });
  }

  getUnitCancellationPolicy(unitId: string): Observable<UnitCancellationPolicyResponse> {
    return this.http.get<UnitCancellationPolicyResponse>(`${this.apiUrl}/${unitId}/cancellation-policy`);
  }

  reviewUnitCancellationPolicy(unitId: string, decision: 'Approved' | 'Rejected', rejectionReason: string | null): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/cancellation-policy/review`, { decision, rejectionReason });
  }

  getUnitDeposit(unitId: string): Observable<UnitDepositResponse> {
    return this.http.get<UnitDepositResponse>(`${this.apiUrl}/${unitId}/deposit`);
  }

  reviewUnitDeposit(unitId: string, decision: 'Approved' | 'Rejected', rejectionReason: string | null): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/deposit/review`, { decision, rejectionReason });
  }

  reviewUnitTerms(unitId: string, decision: 'Approved' | 'Rejected', rejectionReason: string | null): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/terms/review`, { decision, rejectionReason });
  }

  getUnitServices(unitId: string): Observable<UnitServicesResponse> {
    return this.http.get<UnitServicesResponse>(`${this.apiUrl}/${unitId}/services`);
  }

  getUnitLicense(unitId: string): Observable<UnitLicenseResponse> {
    return this.http.get<UnitLicenseResponse>(`${this.apiUrl}/${unitId}/license`);
  }

  reviewUnitLicense(unitId: string, decision: 'Approved' | 'Rejected', rejectionReason: string | null): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/license/review`, { decision, rejectionReason });
  }

  // Both endpoints return the bare settings object (no { data } envelope).
  getAutoApprovalSettings(): Observable<UnitAutoApprovalSettings> {
    return this.http.get<UnitAutoApprovalSettings>(`${this.apiUrl}/auto-approval-settings`);
  }

  updateAutoApprovalSettings(body: UnitAutoApprovalSettingsUpdate): Observable<UnitAutoApprovalSettings> {
    return this.http.put<UnitAutoApprovalSettings>(`${this.apiUrl}/auto-approval-settings`, {
      pricingTolerancePercent: body.pricingTolerancePercent,
      depositTolerancePercent: body.depositTolerancePercent,
    });
  }

  approveUnit(unitId: string, finalNotes: string): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/approve`, { finalNotes });
  }

  rejectUnit(unitId: string, finalNotes: string): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/reject`, { finalNotes });
  }

  reviewUnitAccess(
    unitId: string,
    body: {
      decision: string;
      rejectionReason: string | null;
      photos: { category: string; decision: string; rejectionReason: string | null }[];
    }
  ): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/access/review`, body);
  }

  reviewUnitPhotos(
    unitId: string,
    body: {
      photos: { mediaId: number; decision: string; rejectionReason: string | null }[];
      decision: string;
      rejectionReason: string | null;
    }
  ): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${unitId}/photos/review`, body);
  }

  /** "سعة فرد واحد / فردين / ٣ أفراد / ١١ فردًا" — "1 guest / 2 guests" (BUG-2421). */
  private capacityLabel(n: number, lang: string): string {
    if (lang !== 'ar') return n === 1 ? '1 guest' : `${n} guests`;
    switch (new Intl.PluralRules('ar').select(n)) {
      case 'one': return 'سعة فرد واحد';
      case 'two': return 'سعة فردين';
      case 'few': return `سعة ${n} أفراد`;
      case 'many': return `سعة ${n} فردًا`;
      default:    return `سعة ${n} فرد`;
    }
  }

  private mapToUnitCard(u: UnitApiItem): UnitCardItem {
    const lang = this.coreService.getOptionsSignal()().language;
    return {
      id:          String(u.unitId),
      unitNumber:  String(u.apartmentNumberInFloor),
      title:       u.name ?? `${u.unitTypeName} ${u.apartmentNumberInFloor}`,
      floor:       lang === 'ar' ? `الدور ${u.floorNumber}` : `Floor ${u.floorNumber}`,
      capacity:    u.maxGuests != null ? this.capacityLabel(u.maxGuests, lang) : '—',
      status:      this.resolveUnitStatus(u),
      type:        u.unitTypeName,
      typeIconKey: u.unitTypeIconKey ?? null,
      typeIconUrl: u.unitTypeIconUrl ?? null,
      description: u.description ?? '',
      district:    u.district ?? null,
      rooms:       0,
      hasPool:     false,
      // UnderReview / Approved / HasPendingChanges; the 'draft' tab is trusted over reviewStatus (see loader).
      canBan:      this.activeTab() !== 'draft' && [2, 3, 5].some(s => this.isReviewStatus(u, s)),
      propertyId:  String(u.propertyId),
      banReason:   u.banReason ?? null,
      bannedAt:    u.bannedAt ?? null,
      bannedByProperty: !!u.bannedByProperty,
      propertyBanned:   u.propertyAdminReviewStatus === 'Banned',
    };
  }

  private resolveUnitStatus(u: UnitApiItem): UnitStatus {
    if (this.activeTab() === 'pendingChanges') {
      return this.isReviewStatus(u, 6) ? 'pendingAfterRejection' : 'pendingChanges';
    }
    return this.tabToUnitStatus(this.activeTab());
  }

  // 0=Draft, 1=Pending, 2=UnderReview, 3=Approved, 4=Rejected, 5=HasPendingChanges, 6=PendingAfterRejection
  private isReviewStatus(u: UnitApiItem, status: number): boolean {
    if (typeof u.reviewStatus === 'number') return u.reviewStatus === status;
    const names: Record<number, string> = {
      0: 'Draft', 1: 'Pending', 2: 'UnderReview', 3: 'Approved', 4: 'Rejected', 5: 'HasPendingChanges', 6: 'PendingAfterRejection',
    };
    return u.reviewStatus === names[status];
  }

  private tabToUnitStatus(tab: UnitTab): UnitStatus {
    switch (tab) {
      case 'draft':          return 'draft';
      case 'published':      return 'active';
      case 'new':            return 'pending';
      case 'underReview':    return 'underReview';
      case 'rejected':       return 'stopped';
      case 'pendingChanges': return 'pendingChanges';
      case 'banned':         return 'banned';
    }
  }

  private reviewDecisionsSubject = new BehaviorSubject<Record<string, UnitReviewDecision>>({});

  getReviewDecisions(): Observable<Record<string, UnitReviewDecision>> {
    return this.reviewDecisionsSubject.asObservable();
  }

  setReviewDecision(buildingId: string, unitId: string, sectionKey: string, decision: UnitReviewDecision): void {
    const key = `${buildingId}:${unitId}:${sectionKey}`;
    this.reviewDecisionsSubject.next({ ...this.reviewDecisionsSubject.value, [key]: decision });
  }

  getReviewDecision(buildingId: string, unitId: string, sectionKey: string): UnitReviewDecision | undefined {
    return this.reviewDecisionsSubject.value[`${buildingId}:${unitId}:${sectionKey}`];
  }

  setTab(tab: UnitTab): void {
    this.activeTab.set(tab);
    this.buildingsPage.set(1);
  }

  setSearch(query: string): void {
    this.search.set(query);
  }

  setSortOrder(order: UnitSortOrder): void {
    this.sortOrder.set(order);
    this.buildingsPage.set(1);
  }

  setAccountFilter(id: string): void {
    this.accountId.set(id);
    this.buildingsPage.set(1);
  }

  setPropertyFilter(id: string): void {
    this.propertyId.set(id);
    this.buildingsPage.set(1);
  }

  goToBuildingPage(page: number): void {
    this.buildingsPage.set(page);
  }

  /** Refetches the current list and stats, e.g. after a ban changed a unit's status. */
  reload(): void {
    this._unitsResource.reload();
    this._statsResource.reload();
  }
}
