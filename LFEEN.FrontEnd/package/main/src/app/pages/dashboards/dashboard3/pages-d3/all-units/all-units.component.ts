import { CommonModule } from '@angular/common';
import { Component, inject, effect, signal, untracked, ChangeDetectorRef, AfterViewInit, OnDestroy, ElementRef, ViewChild, NgZone, Injector, afterNextRender } from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { skip } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { MaterialModule } from 'src/app/material.module';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { MetricCard, TabOption, ViewMode, BuildFilterOption } from '../../interfaces/dashboard-sub-header.model';
import { FilterItem, UnitsService, UnitSortOrder } from '../../services/units.service';
import { BuildingWithUnits, UnitTab } from '../../interfaces/unit-card.model';
import { CardsUnitsComponent } from './cards-units/cards-units.component';
import { AutoApprovalSettingsDialogComponent } from './auto-approval-settings-dialog/auto-approval-settings-dialog.component';
import { LoginService } from '../../services/login/login.service';
import { formatNumber, getVisiblePages } from 'src/app/utils/pagination.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CountUpDirective } from '../../directives/count-up.directive';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

/** The service's starting tab — left out of the URL. */
const DEFAULT_UNIT_TAB: UnitTab = 'new';

@Component({
  selector: 'app-all-units',
  standalone: true,
  imports: [
    CommonModule,
    TablerIconsModule,
    TranslateModule,
    MaterialModule,
    DashboardLoadingComponent,
    DashboardEmptyComponent,
    CardsUnitsComponent,
    AppPluralPipe,
    CountUpDirective,
    CatalogIconComponent, RovingFocusDirective
  ],
  templateUrl: './all-units.component.html',
  styleUrl: './all-units.component.scss'
})
export class AllUnitsComponent implements AfterViewInit, OnDestroy {
  private unitsService = inject(UnitsService);
  private cdr          = inject(ChangeDetectorRef);
  private translate    = inject(TranslateService);
  private dialog       = inject(MatDialog);
  private login        = inject(LoginService);
  private route        = inject(ActivatedRoute);
  private router       = inject(Router);

  activeTab: string = this.unitsService.activeTab();
  searchQuery       = '';
  /** The API rejects a longer search with a 400 (BUG-3634). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  activeFilters: Record<string, string> | undefined;
  viewMode: ViewMode = 'list';
  buildingsWithUnits: BuildingWithUnits[] = [];
  isLoading    = false;
  /** The units request failed — shown as error + retry instead of "no units". */
  loadError    = false;
  /** The failed load was a 403 (BUG-2496). */
  loadForbidden = false;
  totalCount   = 0;
  totalPages   = 1;
  currentPage  = 1;

  metrics: MetricCard[] = [
    { titleKey: 'd3.allUnits.cards.totalUnits',        value: '—', icon: 'building',     tone: 'black'  },
    { titleKey: 'd3.allUnits.cards.activeUnits',      value: '—', icon: 'circle-check', tone: 'green'  },
    { titleKey: 'd3.allUnits.cards.unpublishedUnits',  value: '—', icon: 'player-pause', tone: 'gray'   },
    { titleKey: 'd3.allUnits.cards.underReviewUnits', value: '—', icon: 'clock-hour-3', tone: 'orange' }
  ];

  tabs: TabOption[] = [
    { id: 'draft',       labelKey: 'd3.allUnits.tabs.draft'       },
    { id: 'published',   labelKey: 'd3.allUnits.tabs.published'   },
    { id: 'new',         labelKey: 'd3.allUnits.tabs.new'         },
    { id: 'underReview', labelKey: 'd3.allUnits.tabs.underReview' },
    { id: 'pendingChanges', labelKey: 'd3.allUnits.tabs.pendingChanges' },
    { id: 'rejected',    labelKey: 'd3.allUnits.tabs.rejected'    },
    { id: 'banned',      labelKey: 'd3.allUnits.tabs.banned'      }
  ];

  filterOptions: BuildFilterOption[] = [
    {
      id: 'account',
      labelKey: 'd3.allUnits.filters.allAccounts',
      items: [{ value: 'all', labelKey: 'd3.allUnits.filters.allAccounts' }]
    },
    {
      id: 'property',
      labelKey: 'd3.allUnits.filters.allProperties',
      items: [{ value: 'all', labelKey: 'd3.allUnits.filters.allProperties' }]
    },
    {
      id: 'sort',
      labelKey: 'd3.allUnits.filters.sortNewest',
      items: [
        { value: 'newest',           labelKey: 'd3.allUnits.filters.sortNewest'           },
        { value: 'oldest',           labelKey: 'd3.allUnits.filters.sortOldest'           },
        { value: 'highestOccupancy', labelKey: 'd3.allUnits.filters.sortHighestOccupancy' },
      ]
    }
  ];

  searchPlaceholder = 'd3.allUnits.filters.searchPlaceholder';

  /** The building and account dropdowns load one page and search on the server. */
  readonly serverSearchFilterIds = ['account', 'property'];

  private readonly propertyFilterSearch = signal('');
  private readonly accountFilterSearch  = signal('');
  /** Kept so the chosen entry stays in its dropdown (and on the pill) when a search doesn't return it. */
  private readonly selectedPropertyItem = signal<FilterItem | null>(null);
  private readonly selectedAccountItem  = signal<FilterItem | null>(null);
  /** The account chosen in this page's account dropdown ('' = all); narrows the building dropdown (BUG-3914). */
  private readonly chosenAccountId = signal('');

  // Owned by this component (not the root UnitsService) so leaving the page cancels any
  // filter request still in flight; a new search term or account cancels the previous one.
  private readonly propertiesFilterResource = rxResource({
    request: () => ({ search: this.propertyFilterSearch(), accountId: this.chosenAccountId() }),
    loader: ({ request }) => this.unitsService.searchPropertiesForFilter(request.search, request.accountId),
  });
  private readonly accountsFilterResource = rxResource({
    request: () => this.accountFilterSearch(),
    loader: ({ request }) => this.unitsService.searchAccountsForFilter(request),
  });

  onFilterSearch(change: { filterId: string; term: string }): void {
    if (change.filterId === 'property') this.propertyFilterSearch.set(change.term);
    if (change.filterId === 'account')  this.accountFilterSearch.set(change.term);
  }

  private withSelected(items: FilterItem[], selected: FilterItem | null): FilterItem[] {
    if (!selected || items.some(i => i.value === selected.value)) return items;
    return [selected, ...items];
  }

  private findFilterItem(filterId: string, value: string): FilterItem | null {
    if (!value) return null;
    const item = this.filterOptions.find(f => f.id === filterId)?.items.find(i => i.value === value) as FilterItem | undefined;
    return item ? { value: item.value, labelKey: item.labelKey, accountId: item.accountId, accountName: item.accountName } : null;
  }

  retryLoad(): void {
    this.unitsService.reload();
  }

  constructor() {
    this.applyTabFromUrl();
    // The service is app-wide and keeps its last list and stats; refetch both on every
    // visit so they're current, and a network failure shows up (BUG-3353).
    this.unitsService.reload();

    // sync main data
    effect(() => {
      this.buildingsWithUnits = this.unitsService.paginatedBuildings();
      this.isLoading   = this.unitsService.isLoading();
      this.loadError   = this.unitsService.loadFailed();
      this.loadForbidden = this.unitsService.loadForbidden();
      // resource() drops its value while a new page loads; keep the last totals so the
      // pager stays mounted and the focused page button keeps focus (BUG-3046).
      if (!this.isLoading) {
        this.totalCount = this.unitsService.totalCount();
        this.totalPages = this.unitsService.totalBuildingPages();
      }
      this.currentPage = this.unitsService.buildingsPage();

      const s = this.unitsService.unitStats();
      if (this.unitsService.statsFailed()) {
        // "—" rather than stale or zero figures when the stats request failed.
        this.metrics = this.metrics.map(m => ({ ...m, value: '—' }));
        this.summary = null;
      } else if (s) {
        this.metrics = [
          { ...this.metrics[0], value: formatNumber(s.total)             },
          { ...this.metrics[1], value: formatNumber(s.activeOrPublished) },
          { ...this.metrics[2], value: formatNumber(s.pendingOrRejected) },
          { ...this.metrics[3], value: formatNumber(s.underReview)       },
        ];
        // stats aren't affected by the active filter, so this count holds on every tab.
        this.tabs = this.tabs.map(t => t.id === 'banned' ? { ...t, count: s.banned ?? null } : t);
        const others = Math.max(0, s.total - s.activeOrPublished - s.pendingOrRejected - s.underReview);
        this.summary = { total: s.total, parts: [
          { labelKey: 'd3.allUnits.cards.activeUnits',      count: s.activeOrPublished, color: '#16A34A' },
          { labelKey: 'd3.allUnits.cards.unpublishedUnits', count: s.pendingOrRejected, color: '#C9C9C3' },
          { labelKey: 'd3.allUnits.cards.underReviewUnits', count: s.underReview,       color: '#D97706' },
          { labelKey: 'd3.allUnits.layout.others',          count: others,              color: '#E8E8E4' },
        ] };
      }

      this.cdr.markForCheck();
      this.placeThumbs();
    });

    // sync filter dropdowns from the server-searched results
    effect(() => {
      const accounts   = this.withSelected(
        this.unitsService.toAccountFilterItems(this.accountsFilterResource.value() ?? []),
        this.selectedAccountItem(),
      );
      const properties = this.withSelected(this.propertiesFilterResource.value() ?? [], this.selectedPropertyItem());
      this.filterOptions = this.filterOptions.map(f => {
        if (f.id === 'account') {
          return {
            ...f,
            items: [
              { value: 'all', labelKey: 'd3.allUnits.filters.allAccounts' },
              ...accounts,
            ]
          };
        }
        if (f.id === 'property') {
          return {
            ...f,
            items: [
              { value: 'all', labelKey: 'd3.allUnits.filters.allProperties' },
              ...properties,
            ]
          };
        }
        return f;
      });
      this.cdr.markForCheck();
    });

    // BUG-3952: the tab and page are written to the URL whenever they change.
    effect(() => {
      const tab = this.unitsService.activeTab();
      const page = this.unitsService.buildingsPage();
      untracked(() => this.syncUrl(tab, page));
    });

    // A page past the end (e.g. an old link): go to the last one.
    effect(() => {
      if (this.unitsService.isLoading() || this.unitsService.loadFailed()) return;
      const last = this.unitsService.totalBuildingPages();
      if (this.unitsService.totalCount() > 0 && this.unitsService.buildingsPage() > last) {
        this.unitsService.goToBuildingPage(last);
      }
    });

    // Later query changes on this same page (the side menu, an in-app link).
    this.route.queryParamMap
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(q => {
        if (!this.applyTabFromUrl(q)) this.syncUrl(this.unitsService.activeTab(), this.unitsService.buildingsPage());
      });
  }

  // A link may ask for a tab (e.g. a unit notification whose unit couldn't be opened lands
  // on "pending changes"). BUG-3952: the tab and page now stay in the URL (kept in step by
  // syncUrl) so a copied link opens on them; only the one-off building narrowing
  // (property / propertyName) is dropped once applied. Without ?tab= / ?page= the tab and
  // page the service kept (coming back from a unit's review) stay. Returns whether the URL
  // changed the service state.
  private applyTabFromUrl(params: ParamMap = this.route.snapshot.queryParamMap): boolean {
    const hasTab = params.has('tab');
    if (!hasTab && !params.has('page')) return false;
    const t = params.get('tab');
    const validTab = !!t && this.tabs.some(x => x.id === t);
    const tab = validTab ? t! : DEFAULT_UNIT_TAB;
    const n = Number(params.get('page'));
    const page = Number.isInteger(n) && n >= 1 ? n : 1;
    let changed = false;
    if (tab !== this.unitsService.activeTab()) {
      this.onTabChange(tab);
      changed = true;
    }
    // Before the page: setting the building filter sends the list back to page 1.
    if (validTab && params.get('property')) {
      this.applyPropertyFromUrl(params.get('property'), params.get('propertyName'));
      changed = true;
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { property: null, propertyName: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
    if (page !== this.unitsService.buildingsPage()) {
      this.unitsService.goToBuildingPage(page);
      changed = true;
    }
    return changed;
  }

  private syncUrl(tab: string, page: number): void {
    const q = this.route.snapshot.queryParamMap;
    const wantTab = tab === DEFAULT_UNIT_TAB ? null : tab;
    const wantPage = page > 1 ? String(page) : null;
    if (q.get('tab') === wantTab && q.get('page') === wantPage) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: wantTab, page: wantPage },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  // BUG-4096: a unit's final review lands here narrowed to that unit's building. Set the
  // pill (with the building's name, since its dropdown hasn't loaded yet) together with
  // the service filter, so the list and the pill agree and "clear filters" undoes both.
  private applyPropertyFromUrl(propertyId: string | null, propertyName: string | null): void {
    if (!propertyId) return;
    const item: FilterItem = { value: propertyId, labelKey: propertyName || propertyId };
    this.selectedPropertyItem.set(item);
    this.selectedFilters = { ...this.selectedFilters, property: propertyId };
    this.activeFilters = { ...this.selectedFilters };
    this.filterOptions = this.filterOptions.map(f =>
      f.id === 'property' ? { ...f, items: [...f.items, item] } : f
    );
    this.unitsService.setPropertyFilter(propertyId);
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  /** Units.ManageSettings — only SuperAdmin has it by default. */
  get canManageSettings(): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === 'units.managesettings');
  }

  openAutoApprovalSettings(): void {
    if (!this.canManageSettings) return;
    this.dialog.open(AutoApprovalSettingsDialogComponent, {
      width: '720px',
      maxWidth: '95vw',
      autoFocus: 'dialog',
      ariaLabelledBy: 'aa-dialog-title',
    });
  }

  get isReviewTab(): boolean {
    return this.activeTab === 'new' || this.activeTab === 'underReview' || this.activeTab === 'pendingChanges';
  }

  onTabChange(tab: string): void {
    this.activeTab = tab;
    this.unitsService.setTab(tab as UnitTab);
    this.placeThumbs();
  }

  onSearch(query: string): void {
    query = clampSearch(query);
    this.searchQuery = query;
    this.unitsService.setSearch(query);
  }

  /** Search / account / property narrow the list; sort only reorders it, so it doesn't count. */
  get hasFilters(): boolean {
    return !!(this.unitsService.searchQuery().trim() || this.unitsService.accountId() || this.unitsService.propertyId());
  }

  clearFilters(): void {
    this.onSearch('');
    this.selectedFilters = { ...this.selectedFilters, account: 'all', property: 'all' };
    // A new object each time so the dropdown pills pick up the reset.
    this.activeFilters = { account: 'all', property: 'all' };
    this.selectedAccountItem.set(null);
    this.selectedPropertyItem.set(null);
    this.chosenAccountId.set('');
    this.unitsService.setAccountFilter('');
    this.unitsService.setPropertyFilter('');
  }

  onFiltersChange(filters: Record<string, string>): void {
    this.selectedFilters = { ...this.selectedFilters, ...filters };
    const accountId  = filters['account']  === 'all' ? '' : (filters['account']  ?? '');
    let   propertyId = filters['property'] === 'all' ? '' : (filters['property'] ?? '');
    const sort       = (filters['sort'] ?? 'newest') as UnitSortOrder;
    // BUG-3914: moving to another account drops a chosen building that isn't that account's
    // (or whose account isn't known, e.g. one opened from a link), instead of listing nothing.
    // Going back to "all accounts" keeps it.
    if (propertyId && accountId && accountId !== this.chosenAccountId()) {
      const property = this.findFilterItem('property', propertyId) ?? this.selectedPropertyItem();
      if (property?.accountId !== accountId) {
        propertyId = '';
        this.selectedFilters = { ...this.selectedFilters, property: 'all' };
      }
    }
    this.chosenAccountId.set(accountId);
    this.selectedAccountItem.set(this.findFilterItem('account', accountId));
    this.selectedPropertyItem.set(this.findFilterItem('property', propertyId));
    this.unitsService.setAccountFilter(accountId);
    this.unitsService.setPropertyFilter(propertyId);
    this.unitsService.setSortOrder(sort);
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode = mode;
    this.placeThumbs();
  }

  // ── Redesign: summary + toolbar (same as the buildings page) ─────────────

  /** Current value of each dropdown (account, property, sort). */
  // The service keeps the sort across navigation, so the dropdown starts from it (BUG-3913).
  selectedFilters: Record<string, string> = { account: 'all', property: 'all', sort: this.unitsService.sortOrder() };

  /** Stats split for the summary panel; null while loading or after a failed load. */
  summary: { total: number; parts: { labelKey: string; count: number; color: string }[] } | null = null;
  /** Part hovered in the breakdown — its bar segment stays lit, the rest dim. */
  focusedPart: number | null = null;
  /** Thousands grouping for template strings (bar tooltips). */
  readonly formatNumber = formatNumber;

  share(count: number): number {
    return this.summary?.total ? Math.round((count / this.summary.total) * 100) : 0;
  }

  filterItems(id: string) {
    return this.filterOptions.find(f => f.id === id)?.items ?? [];
  }

  filterValue(id: string): string {
    return this.selectedFilters[id] ?? 'all';
  }

  filterLabel(id: string): string {
    const item = this.filterItems(id).find(i => i.value === this.filterValue(id));
    return item ? this.translate.instant(item.labelKey) : '';
  }

  isServerSearch(id: string): boolean {
    return this.serverSearchFilterIds.includes(id);
  }

  /** Search text inside the open filter menu. */
  menuQuery = '';

  onMenuSearch(id: string, term: string): void {
    term = clampSearch(term);
    this.menuQuery = term;
    if (this.isServerSearch(id)) this.onFilterSearch({ filterId: id, term });
  }

  optionLabel(id: string, item: { value: string; labelKey: string }): string {
    if (item.value === 'all') {
      return this.translate.instant(id === 'account' ? 'd3.allUnits.filters.allAccounts' : 'd3.allUnits.filters.allProperties');
    }
    return this.translate.instant(item.labelKey);
  }

  /**
   * The owning account shown beside a building in its dropdown while no account is chosen,
   * so same-named buildings can be told apart (BUG-3914). Empty once an account narrows the list.
   */
  propertyOwner(id: string, item: FilterItem): string {
    if (id !== 'property' || item.value === 'all' || this.chosenAccountId()) return '';
    return item.accountName?.trim() ?? '';
  }

  ddLabel(id: string): string {
    const item = this.filterItems(id).find(i => i.value === this.filterValue(id));
    return item ? this.optionLabel(id, item) : this.optionLabel(id, { value: 'all', labelKey: '' });
  }

  menuItems(id: string) {
    // Server-searched lists come back filtered already.
    if (this.isServerSearch(id)) return this.filterItems(id);
    const q = this.menuQuery.trim().toLowerCase();
    const items = this.filterItems(id);
    return q ? items.filter(i => i.value === 'all' || this.optionLabel(id, i).toLowerCase().includes(q)) : items;
  }

  setFilter(id: string, value: string): void {
    this.onFiltersChange({ ...this.selectedFilters, [id]: value });
    this.activeFilters = { ...this.selectedFilters };
    // A new search should start from the full list next time the menu opens.
    if (this.isServerSearch(id)) this.onFilterSearch({ filterId: id, term: '' });
  }

  // Sliding indicator under the active tab / view (measured from the top-left, also in RTL).
  @ViewChild('tabsSeg') private tabsSeg?: ElementRef<HTMLElement>;
  @ViewChild('viewsSeg') private viewsSeg?: ElementRef<HTMLElement>;
  private zone = inject(NgZone);
  private injector = inject(Injector);
  private resizeObs?: ResizeObserver;

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.resizeObs = new ResizeObserver(() => this.measureThumbs());
      if (this.tabsSeg) this.resizeObs.observe(this.tabsSeg.nativeElement);
      if (this.viewsSeg) this.resizeObs.observe(this.viewsSeg.nativeElement);
      document.fonts?.ready.then(() => this.measureThumbs());
    });
    this.placeThumbs();
  }

  ngOnDestroy(): void {
    this.resizeObs?.disconnect();
  }

  private placeThumbs(): void {
    afterNextRender(() => this.measureThumbs(), { injector: this.injector });
  }

  private measureThumbs(): void {
    for (const seg of [this.tabsSeg?.nativeElement, this.viewsSeg?.nativeElement]) {
      const thumb = seg?.querySelector<HTMLElement>('.ab-seg__thumb');
      const on = seg?.querySelector<HTMLElement>('.is-active');
      if (!thumb) continue;
      if (!on) { thumb.style.opacity = '0'; continue; }
      thumb.style.opacity = '1';
      thumb.style.width = on.offsetWidth + 'px';
      thumb.style.height = on.offsetHeight + 'px';
      thumb.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
    }
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.unitsService.goToBuildingPage(page);
  }
}
