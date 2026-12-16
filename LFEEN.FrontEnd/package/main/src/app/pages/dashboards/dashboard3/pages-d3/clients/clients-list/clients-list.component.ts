import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, Subscription, debounceTime, distinctUntilChanged } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { SanctionBadgesComponent } from 'src/app/components/dashboard3/sanctions/sanction-badges/sanction-badges.component';
import { SanctionsLogComponent } from 'src/app/components/dashboard3/sanctions/sanctions-log/sanctions-log.component';
import { SanctionSelectComponent, SanctionSelectOption } from 'src/app/components/dashboard3/sanctions/sanction-select/sanction-select.component';
import { riyadhDate, sanctionErrorCode } from 'src/app/components/dashboard3/sanctions/sanction-ui.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { ClientsService } from '../../../services/clients.service';
import { ClientListItem, ClientProfileFilter, ClientSanctionFilter, clientName } from '../../../interfaces/client.model';
import { isForbiddenError } from '../../../utils/transport-error.util';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../../utils/search-text.util';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

const PAGE_SIZE = 20;
const SANCTION_VALUES: ClientSanctionFilter[] = ['', 'active', 'suspension', 'ban', 'none'];
const PROFILE_VALUES: ClientProfileFilter[] = ['', 'completed', 'incomplete'];

/**
 * TAS-2552 phase 2: everyone who signed in to the client app, with the platform action badges.
 * Filters live in the URL so Back from a client lands on the same list (guide §7.2).
 */
@Component({
  selector: 'app-clients-list',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent,
    SanctionBadgesComponent, SanctionsLogComponent, AppPluralPipe, SanctionSelectComponent, RovingFocusDirective],
  templateUrl: './clients-list.component.html',
  styleUrl: './clients-list.component.scss',
})
export class ClientsListComponent implements OnInit {
  private service = inject(ClientsService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private rowLinks = inject(RowLinkService);
  private destroyRef = inject(DestroyRef);

  readonly sanctionOptions: SanctionSelectOption[] = SANCTION_VALUES.map(v => ({ value: v, label: `d3.sanctions.filter.${v || 'all'}` }));
  readonly profileOptions: SanctionSelectOption[] = PROFILE_VALUES.map(v => ({ value: v, label: `d3.clients.profile.${v || 'all'}` }));

  tab: 'clients' | 'sanctions' = 'clients';
  search = '';
  /** The API rejects a longer search with a 400 (BUG-3872). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  sanction: ClientSanctionFilter = '';
  profile: ClientProfileFilter = '';
  currentPage = 1;

  rows: ClientListItem[] = [];
  totalCount = 0;
  totalPages = 1;
  loading = false;
  loadError: 'error' | 'forbidden' | null = null;

  private search$ = new Subject<string>();
  private loadSub?: Subscription;

  /** The URL state this page last showed — or wrote itself — so its own navigations aren't re-applied. */
  private urlKey: string | null = null;

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.currentPage = 1;
        this.syncUrl();
        this.load();
      });

    // BUG-3220: the page is reused when only its query changes (side menu, an in-app link), so
    // follow the URL instead of reading it once — otherwise /clients keeps showing the actions log.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.applyUrl(q));
  }

  private applyUrl(q: ParamMap): void {
    const tab = q.get('tab') === 'sanctions' ? 'sanctions' : 'clients';
    // BUG-3233: on the actions tab, search/page belong to the sanctions log — not this list.
    if (tab === 'sanctions') {
      const key = this.keyOf('sanctions');
      if (key === this.urlKey) return;
      this.urlKey = key;
      this.tab = 'sanctions';
      return;
    }

    // An address edited by hand can carry a longer search than the box allows (BUG-3872).
    const search = clampSearch(q.get('search'));
    const s = (q.get('sanction') ?? '') as ClientSanctionFilter;
    const sanction = SANCTION_VALUES.includes(s) ? s : '';
    const p = (q.get('profile') ?? '') as ClientProfileFilter;
    const profile = PROFILE_VALUES.includes(p) ? p : '';
    // A fraction, negative or non-number page would reach the API as an invalid pageNumber.
    const n = Number(q.get('page'));
    const page = Number.isInteger(n) && n >= 1 ? n : 1;

    const key = this.keyOf('clients', search.trim(), sanction, profile, page);
    if (key === this.urlKey) return;
    this.urlKey = key;
    this.tab = 'clients';
    this.search = search;
    this.sanction = sanction;
    this.profile = profile;
    this.currentPage = page;
    this.load();
  }

  /** What the URL holds for a state — a personal search never goes in it (see syncUrl). */
  private keyOf(tab: 'clients' | 'sanctions', search = '', sanction = '', profile = '', page = 1): string {
    return tab === 'sanctions' ? 'sanctions' : JSON.stringify([search, sanction, profile, page]);
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get hasFilters(): boolean {
    return !!(this.search.trim() || this.sanction || this.profile);
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  setTab(tab: 'clients' | 'sanctions'): void {
    if (tab === this.tab) return;
    this.tab = tab;
    this.syncUrl();
    if (tab === 'clients') this.load();
  }

  onSearch(value: string): void {
    value = clampSearch(value);
    this.search = value;
    this.search$.next(value.trim());
  }

  onFilterChange(): void {
    this.currentPage = 1;
    this.syncUrl();
    this.load();
  }

  resetFilters(): void {
    this.search = '';
    this.sanction = '';
    this.profile = '';
    this.onFilterChange();
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.syncUrl();
    this.load();
  }

  /** Only the filters and the user id ever go in the URL — no phone, e-mail or ID (guide §11.9). */
  private syncUrl(): void {
    const search = this.tab === 'clients' && this.search.trim() && !this.looksPersonal(this.search) ? this.search.trim() : '';
    this.urlKey = this.keyOf(this.tab, search, this.sanction, this.profile, this.currentPage);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        tab: this.tab === 'sanctions' ? 'sanctions' : null,
        search: search || null,
        sanction: this.tab === 'clients' ? this.sanction || null : null,
        profile: this.tab === 'clients' ? this.profile || null : null,
        page: this.tab === 'clients' && this.currentPage > 1 ? this.currentPage : null,
      },
      replaceUrl: true,
    });
  }

  /** A phone, e-mail or ID number typed in the search box stays out of the URL. */
  private looksPersonal(text: string): boolean {
    return /@|\d{4,}/.test(text);
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.loadSub = this.service.list({
      search: this.search,
      sanction: this.sanction,
      profile: this.profile,
      pageNumber: this.currentPage,
      pageSize: PAGE_SIZE,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: page => {
        this.rows = page.items ?? [];
        this.totalCount = page.totalCount ?? 0;
        this.totalPages = Math.max(1, page.totalPages ?? 1);
        this.loading = false;
        if (this.currentPage > this.totalPages) this.changePage(this.totalPages);
      },
      error: err => {
        this.loading = false;
        const code = sanctionErrorCode(err);
        if (code === 'CLIENT_FILTER_SANCTION_INVALID' || code === 'CLIENT_FILTER_PROFILE_INVALID') {
          this.sanction = '';
          this.profile = '';
          this.onFilterChange();
          return;
        }
        this.rows = [];
        this.loadError = isForbiddenError(err) ? 'forbidden' : 'error';
      },
    });
  }

  private clientTree(c: ClientListItem) {
    return this.router.createUrlTree([this.lang, 'd3', 'clients', c.userId]);
  }

  /** The row's real address, for its link (BUG-4026). */
  clientHref(c: ClientListItem): string {
    return this.rowLinks.href(this.clientTree(c));
  }

  open(c: ClientListItem, event?: Event): void {
    this.rowLinks.open(this.clientTree(c), event);
  }

  name(c: ClientListItem): string {
    return clientName(c, this.lang) ?? '—';
  }

  date(v: string | null | undefined): string {
    return riyadhDate(v, this.lang, false);
  }
}
