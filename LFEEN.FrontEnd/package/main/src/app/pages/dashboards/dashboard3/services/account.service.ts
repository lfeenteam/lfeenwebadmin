import { Injectable, signal, computed, inject, ResourceStatus } from '@angular/core';
import { isForbiddenError } from '../utils/transport-error.util';
import { HttpClient } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { rxResource } from '@angular/core/rxjs-interop';
import { AccountItem, AccountStats, PaginatedAccountResponse, Account, AccountDetail, AcceptAccountRequest, RejectAccountRequest, AccountSanctionFilter, isSubmittedForReview, AccountEnvironmentFilter, DEFAULT_ACCOUNT_ENVIRONMENT } from '../interfaces/account.model';
import { AccountTab } from '../pages-d3/account-management/components/account-tabs-bar/account-tabs-bar.component';
import { CoreService } from 'src/app/services/core.service';
import { environment } from 'src/environments/environment';
import { DebouncedSearch } from '../utils/debounced-search.util';
import { appLocale } from 'src/app/utils/locale-format.util';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';

@Injectable({ providedIn: 'root' })
export class AccountService {
  private http = inject(HttpClient);
  private coreService = inject(CoreService);
  private readonly apiUrl = `${environment.apiBaseUrl}/api/accounts`;

  readonly currentPage  = signal(1);
  readonly pageSize     = signal(15);
  /** BUG-3950: the box updates at once; the list request waits for a pause in typing. */
  private readonly search = new DebouncedSearch(() => this.currentPage.set(1));
  readonly searchQuery  = this.search.typed;
  readonly activeTab    = signal<AccountTab>('all');
  readonly newestFirst  = signal(true);
  /** TAS-2552: platform action filter ('' = all), on top of the status tab. */
  readonly sanctionFilter = signal<AccountSanctionFilter>('');
  /** TAS-4139: production (default) / demo / all — the list, the cards and the tab counts follow it. */
  readonly environmentFilter = signal<AccountEnvironmentFilter>(DEFAULT_ACCOUNT_ENVIRONMENT);

  private readonly _accountsResource = rxResource({
    request: () => ({
      page:        this.currentPage(),
      pageSize:    this.pageSize(),
      search:      this.search.applied(),
      tab:         this.activeTab(),
      newestFirst: this.newestFirst(),
      sanction:    this.sanctionFilter(),
      environment: this.environmentFilter(),
      lang:        this.coreService.getOptionsSignal()().language,
    }),
    loader: ({ request }) => {
      const params = new URLSearchParams({
        pageNumber:  String(request.page),
        pageSize:    String(request.pageSize),
        newestFirst: String(request.newestFirst),
        // Always sent (also "all"), so the request says what the screen shows.
        environment: request.environment,
      });
      if (request.search) params.set('search', request.search);
      // Filtered on the server so totalCount/totalPages match the tab (empty = all).
      const filter = this.tabToFilterParams(request.tab);
      if (filter.status !== null) params.set('status', filter.status);
      if (filter.isDisabled !== null) params.set('isDisabled', filter.isDisabled);
      if (request.sanction) params.set('sanction', request.sanction);
      return this.http.get<PaginatedAccountResponse>(`${this.apiUrl}?${params}`).pipe(
        catchError(err => {
          // ACCOUNT_FILTER_SANCTION_INVALID: back to "all" rather than an error page (guide §9).
          if (request.sanction && err?.error?.errorCode === 'ACCOUNT_FILTER_SANCTION_INVALID') {
            queueMicrotask(() => this.setSanctionFilter(''));
          }
          return throwError(() => err);
        }),
      );
    }
  });

  /** Re-runs the list request with the current filters (retry after a failed load). */
  retry(): void {
    this._accountsResource.reload();
  }

  // PendingReview=1 | Approved=2 | Rejected=3. Drafts share PendingReview with real requests;
  // the server's PendingReview filter also requires SubmittedForReviewAtUtc, so drafts
  // appear under "all" only, not in the review queue (BUG-2530).
  // BUG-3920: "Active" = Approved and not disabled — the same rule as stats.activeOrPublished and
  // the dashboard's activeMerchants — so the tab's rows match its count. Disabled ones get their own tab.
  tabToFilterParams(tab: AccountTab): { status: string | null; isDisabled: 'true' | 'false' | null } {
    switch (tab) {
      case 'under_review': return { status: '1', isDisabled: null };
      case 'active':       return { status: '2', isDisabled: 'false' };
      case 'disabled':     return { status: '2', isDisabled: 'true' };
      case 'rejected':     return { status: '3', isDisabled: null };
      default:             return { status: null, isDisabled: null };
    }
  }

  readonly rawAccounts = computed(() => this._accountsResource.value()?.data ?? []);
  readonly totalPages   = computed(() => this._accountsResource.value()?.totalPages ?? 1);
  readonly totalCount   = computed(() => this._accountsResource.value()?.totalCount ?? 0);
  readonly isLoading    = this._accountsResource.isLoading;
  /** The list request failed — pages show an error + retry instead of "no accounts". */
  readonly loadFailed   = computed(() => this._accountsResource.status() === ResourceStatus.Error);
  /** The failed load was a 403 — show "no permission", not a connection error (BUG-2496). */
  readonly loadForbidden = computed(() => this.loadFailed() && isForbiddenError(this._accountsResource.error()));
  readonly accountStats = computed<AccountStats | null>(() => this._accountsResource.value()?.stats ?? null);

  readonly accounts = computed<Account[]>(() =>
    this.rawAccounts().map(item => this.mapToAccount(item))
  );

  private mapToAccount(item: AccountItem): Account {
    const lang = this.coreService.getLanguage();
    const displayName = (lang === 'ar' ? item.tradeNameAr : item.tradeNameEn)
      || item.tradeName
      || item.tradeNameAr
      || item.tradeNameEn
      || item.referenceCode;
    return {
      id:               item.accountId,
      name:             displayName,
      type:             this.mapBusinessType(item.businessType),
      status:           this.mapStatus(item),
      onboardingStatus: item.onboardingStatus,
      // CR number for a company; for an individual (SoleProprietorship) core stores the owner's national ID
      // here, and the card labels it "ID Number" (BUG-4260). referenceCode is an internal code, not either.
      idNumber:         item.companyNumber ?? '',
      joinDate:         this.requestDate(item, lang),
      propertyCount:    item.propertyCount,
      avatarInitials:   this.getInitials(displayName),
      logoUrl:          item.logoUrl,
      sanctionKey:      item.sanctionKey ?? null,
      sanctionEndsAtUtc: item.sanctionEndsAtUtc ?? null,
      payoutsOnHold:    !!item.payoutsOnHold,
      isDisabled:       item.isDisabled === true,
      isDemo:           item.isDemo === true,
    };
  }

  // BUG-4260: SoleProprietorship is the individual account (core stores the owner's national ID
  // and the host shows it as "Individual account"), not an "establishment" with a commercial register.
  private mapBusinessType(businessType: string): Account['type'] {
    return businessType === 'RegisteredEntity' ? 'company' : 'individual';
  }

  // "Request date" = when the host submitted, not when the account was created (BUG-2530).
  // A draft has no request yet → "—". Approved/Rejected accounts decided before the column
  // existed (12/11) may have no submit time, so they keep showing createdAt as before.
  private requestDate(item: AccountItem, lang: string): string {
    if (item.submittedForReviewAtUtc) return this.formatDate(item.submittedForReviewAtUtc, lang);
    return item.onboardingStatus === 'PendingReview' ? '' : this.formatDate(item.createdAt, lang);
  }

  private mapStatus(item: AccountItem): Account['status'] {
    switch (item.onboardingStatus) {
      case 'Approved': return 'active';
      case 'Rejected': return 'rejected';
      default:         return isSubmittedForReview(item) ? 'under_review' : 'incomplete';
    }
  }

  private getInitials(name: string): string {
    return nameInitials(name, { fallback: 'A' });
  }

  private formatDate(dateStr: string, lang: string): string {
    const d = new Date(dateStr);
    // Short month so the year fits the card's narrow date cell (BUG-3057): "Nov 26, 2026"
    return d.toLocaleDateString(appLocale(lang), {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  }

  setTab(tab: AccountTab): void {
    this.activeTab.set(tab);
    this.currentPage.set(1);
  }

  setSanctionFilter(value: AccountSanctionFilter): void {
    this.sanctionFilter.set(value);
    this.currentPage.set(1);
  }

  setEnvironmentFilter(value: AccountEnvironmentFilter): void {
    if (value === this.environmentFilter()) return;
    this.environmentFilter.set(value);
    this.currentPage.set(1);
  }

  setSearch(query: string): void {
    this.search.set(query);
  }

  setNewestFirst(value: boolean): void {
    this.newestFirst.set(value);
    this.currentPage.set(1);
  }

  goToPage(page: number): void {
    this.currentPage.set(page);
  }

  getStatusCount(status: number | null): Observable<number> {
    const params = new URLSearchParams({ pageNumber: '1', pageSize: '1' });
    if (status !== null) params.set('status', String(status));
    return this.http.get<PaginatedAccountResponse>(`${this.apiUrl}?${params}`).pipe(
      map(res => res.totalCount)
    );
  }

  getAccountById(id: string): Observable<AccountDetail> {
    return this.http.get<AccountDetail>(`${this.apiUrl}/${id}`);
  }

  acceptAccount(id: string, payload: AcceptAccountRequest): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${id}/accept`, payload);
  }

  rejectAccount(id: string, payload: RejectAccountRequest): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${id}/reject`, payload);
  }
}
