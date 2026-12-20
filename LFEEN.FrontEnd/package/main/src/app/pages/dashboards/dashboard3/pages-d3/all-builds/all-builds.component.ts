import { CommonModule } from '@angular/common';
import { Component, inject, effect, untracked, ChangeDetectorRef, DestroyRef, OnInit, AfterViewInit, OnDestroy, ElementRef, ViewChild, NgZone, Injector, afterNextRender } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BuildingCardItem, BuildingTab } from '../../interfaces/building-card.model';
import { CardsBuildsComponent } from './cards-builds/cards-builds.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { MetricCard, TabOption, ViewMode, BuildFilterOption } from '../../interfaces/dashboard-sub-header.model';
import { BuildingReviewService, BuildingSortOrder } from '../../services/building-review.service';
import { ShellScrollRestorationService } from '../../services/shell-scroll-restoration.service';
import { MaterialModule } from 'src/app/material.module';
import { Subscription, catchError, forkJoin, of, skip } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from '../../utils/language-switch.util';
import { formatNumber, getVisiblePages } from 'src/app/utils/pagination.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CountUpDirective } from '../../directives/count-up.directive';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

/** The service's starting tab — left out of the URL. */
const DEFAULT_BUILDING_TAB: BuildingTab = 'published';

/** The sort dropdown's value as the service's order; anything unknown is "newest" (as before). */
function toBuildingSort(value: string | undefined): BuildingSortOrder {
  return value === 'oldest' || value === 'occupancy' ? value : 'newest';
}

@Component({
  selector: 'app-all-builds',
  standalone: true,
  imports: [
    CommonModule,
    TablerIconsModule,
    TranslateModule,
    MaterialModule,
    DashboardLoadingComponent,
    DashboardEmptyComponent,
    CardsBuildsComponent,
    AppPluralPipe,
    CountUpDirective,
    CatalogIconComponent, RovingFocusDirective
  ],
  templateUrl: './all-builds.component.html',
  styleUrl: './all-builds.component.scss'
})
export class AllBuildsComponent implements OnInit, AfterViewInit, OnDestroy {
  private buildingService = inject(BuildingReviewService);
  private cdr             = inject(ChangeDetectorRef);
  private translate       = inject(TranslateService);
  /** The d3 shell's scroller; optional so the page still works (and tests) outside the shell. */
  private shellScroll     = inject(ShellScrollRestorationService, { optional: true });
  private route           = inject(ActivatedRoute);
  private router          = inject(Router);
  private destroyRef      = inject(DestroyRef);
  private core            = inject(CoreService);
  /** The cities/types request in flight — dropped when a newer one starts (language switch). */
  private filterOptionsSub?: Subscription;

  activeTab: string          = this.buildingService.activeTab();
  // The service keeps search / city / type / sort across navigation (like the tab and page),
  // so start from it — otherwise coming back shows an empty box over a still-filtered list (BUG-2655).
  searchQuery                = this.buildingService.searchQuery();
  /** The API rejects a longer search with a 400 (BUG-3634). */
  readonly searchMax         = ADMIN_SEARCH_MAX_LENGTH;
  selectedFilters: Record<string, string> = {
    status: 'all',
    city: this.buildingService.city() || 'all',
    type: this.buildingService.propertyTypeId() || 'all',
    // BUG-3913: "highest occupancy" is kept too (it used to come back as "newest").
    sort: this.buildingService.sortOrder()
  };
  activeFilters: Record<string, string> | undefined = { ...this.selectedFilters };
  /** Table first; photo cards one click away. */
  viewMode: ViewMode         = 'list';
  allBuildings: BuildingCardItem[] = [];
  isLoading                  = false;
  /** The list request failed — shown as error + retry instead of "no buildings". */
  loadError                  = false;
  /** The failed load was a 403 (BUG-2496). */
  loadForbidden = false;
  totalPages                 = 1;
  currentPage                = 1;
  totalCount                 = 0;
  pageNumbers: number[]      = [];

  metrics: MetricCard[] = [
    { titleKey: 'd3.allBuilds.cards.totalBuildings',        value: '—', icon: 'building',     tone: 'black'  },
    { titleKey: 'd3.allBuilds.cards.activeBuildings',      value: '—', icon: 'circle-check', tone: 'green'  },
    // Same order, icons and tones as the units page; the API has no "inactive" figure (BUG-2413).
    { titleKey: 'd3.allBuilds.cards.unpublishedBuildings', value: '—', icon: 'player-pause', tone: 'gray'   },
    { titleKey: 'd3.allBuilds.cards.underReviewBuildings', value: '—', icon: 'clock-hour-3', tone: 'orange' }
  ];

  tabs: TabOption[] = [
    { id: 'draft',       labelKey: 'd3.allBuilds.tabs.draft'       },
    { id: 'published',   labelKey: 'd3.allBuilds.tabs.published'   },
    { id: 'new',         labelKey: 'd3.allBuilds.tabs.new'         },
    { id: 'underReview', labelKey: 'd3.allBuilds.tabs.underReview' },
    { id: 'pendingChanges', labelKey: 'd3.allBuilds.tabs.pendingChanges' },
    { id: 'rejected',    labelKey: 'd3.allBuilds.tabs.rejected'    },
    { id: 'banned',      labelKey: 'd3.allBuilds.tabs.banned'      }
  ];

  filterOptions: BuildFilterOption[] = [
    {
      id: 'status',
      labelKey: 'd3.allBuilds.filters.allStatuses',
      items: [
        { value: 'all',            labelKey: 'd3.allBuilds.filters.options.all'  },
        { value: 'draft',          labelKey: 'd3.allBuilds.tabs.draft'           },
        { value: 'published',      labelKey: 'd3.allBuilds.tabs.published'       },
        { value: 'new',            labelKey: 'd3.allBuilds.tabs.new'             },
        { value: 'underReview',    labelKey: 'd3.allBuilds.tabs.underReview'     },
        { value: 'pendingChanges', labelKey: 'd3.allBuilds.tabs.pendingChanges'  },
        { value: 'rejected',       labelKey: 'd3.allBuilds.tabs.rejected'        },
        { value: 'banned',         labelKey: 'd3.allBuilds.tabs.banned'          }
      ]
    },
    {
      id: 'city',
      labelKey: 'd3.allBuilds.filters.allCities',
      items: [
        { value: 'all', labelKey: 'd3.allBuilds.filters.options.all' }
      ]
    },
    {
      id: 'type',
      labelKey: 'd3.allBuilds.filters.allTypes',
      items: [
        { value: 'all', labelKey: 'd3.allBuilds.filters.options.all' }
      ]
    },
    {
      id: 'sort',
      labelKey: 'd3.allBuilds.filters.newest',
      items: [
        { value: 'newest',    labelKey: 'd3.allBuilds.filters.newest'               },
        { value: 'oldest',    labelKey: 'd3.allBuilds.filters.options.oldest'        },
        { value: 'occupancy', labelKey: 'd3.allBuilds.filters.options.occupancyHigh' }
      ]
    }
  ];

  searchPlaceholder = 'd3.allBuilds.filters.searchPlaceholder';

  constructor() {
    effect(() => {
      this.activeTab   = this.buildingService.activeTab();
      this.allBuildings = this.buildingService.buildings();
      this.isLoading    = this.buildingService.isLoading();
      this.loadError    = this.buildingService.loadFailed();
      this.loadForbidden = this.buildingService.loadForbidden();
      // resource() drops its value while a new page loads; keep the last totals so the
      // pager stays mounted and the focused page button keeps focus (BUG-3046).
      if (!this.isLoading) {
        this.totalPages = this.buildingService.totalPages();
        this.totalCount = this.buildingService.totalCount();
      }
      this.currentPage  = this.buildingService.currentPage();
      this.pageNumbers  = Array.from({ length: this.totalPages }, (_, i) => i + 1);

      const s = this.buildingService.propertyStats();
      if (this.loadError) {
        // "—" rather than stale or zero figures when the request failed.
        this.metrics = this.metrics.map(m => ({ ...m, value: '—' }));
        this.summary = null;
      } else if (s) {
        this.metrics = [
          { ...this.metrics[0], value: formatNumber(s.total)              },
          { ...this.metrics[1], value: formatNumber(s.activeOrPublished)  },
          { ...this.metrics[2], value: formatNumber(s.pendingOrRejected)  },
          { ...this.metrics[3], value: formatNumber(s.underReview)        },
        ];
        const others = Math.max(0, s.total - s.activeOrPublished - s.pendingOrRejected - s.underReview);
        this.summary = { total: s.total, parts: [
          { labelKey: 'd3.allBuilds.cards.activeBuildings',      count: s.activeOrPublished, color: '#16A34A' },
          { labelKey: 'd3.allBuilds.cards.unpublishedBuildings', count: s.pendingOrRejected, color: '#C9C9C3' },
          { labelKey: 'd3.allBuilds.cards.underReviewBuildings', count: s.underReview,       color: '#D97706' },
          { labelKey: 'd3.allBuilds.layout.others',              count: others,              color: '#E8E8E4' },
        ] };
        // stats aren't affected by the active filter, so this count holds on every tab.
        this.tabs = this.tabs.map(t => t.id === 'banned' ? { ...t, count: s.banned ?? null } : t);
      }

      this.cdr.markForCheck();
      this.placeThumbs();
    });

    // BUG-3952: the tab and page are written to the URL whenever they change, so the address
    // bar can be copied as is.
    effect(() => {
      const tab = this.buildingService.activeTab();
      const page = this.buildingService.currentPage();
      untracked(() => this.syncUrl(tab, page));
    });

    // A page past the end (e.g. an old link): go to the last one.
    effect(() => {
      if (this.buildingService.isLoading() || this.buildingService.loadFailed()) return;
      const last = this.buildingService.totalPages();
      if (this.buildingService.totalCount() > 0 && this.buildingService.currentPage() > last) {
        this.buildingService.goToPage(last);
      }
    });
  }

  ngOnInit(): void {
    const changed = this.applyUrl(this.route.snapshot.queryParamMap);
    // The service is app-wide and keeps its last list; refetch on every visit so the list
    // and the figures above it are current, and a network failure shows up (BUG-3353).
    // (A tab/page taken from the URL already starts a fresh request.)
    if (!changed) this.buildingService.reload();
    this.loadFilterOptions();

    // City and type names come back per Accept-Language — fetch them again on a language
    // switch (BUG-4515, same as BUG-4155).
    languageSwitches(this.translate, this.core.getLanguage())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadFilterOptions());

    // Later query changes on this same page (the side menu, an in-app link).
    this.route.queryParamMap
      .pipe(skip(1), takeUntilDestroyed(this.destroyRef))
      .subscribe(q => {
        if (!this.applyUrl(q)) this.syncUrl(this.buildingService.activeTab(), this.buildingService.currentPage());
      });
  }

  /**
   * BUG-3952: a URL with ?tab= / ?page= opens on them. Without either, the tab and page the
   * service kept (coming back from a building's review) stay — and are written to the URL.
   * Returns whether the service state changed.
   */
  private applyUrl(q: ParamMap): boolean {
    if (!q.has('tab') && !q.has('page')) return false;
    const t = q.get('tab') as BuildingTab;
    const tab: BuildingTab = this.statusFilterTabs.includes(t) ? t : DEFAULT_BUILDING_TAB;
    const n = Number(q.get('page'));
    const page = Number.isInteger(n) && n >= 1 ? n : 1;
    let changed = false;
    if (tab !== this.buildingService.activeTab()) {
      this.onTabChange(tab);
      changed = true;
    }
    if (page !== this.buildingService.currentPage()) {
      this.buildingService.goToPage(page);
      changed = true;
    }
    return changed;
  }

  private syncUrl(tab: BuildingTab, page: number): void {
    const q = this.route.snapshot.queryParamMap;
    const wantTab = tab === DEFAULT_BUILDING_TAB ? null : tab;
    const wantPage = page > 1 ? String(page) : null;
    if (q.get('tab') === wantTab && q.get('page') === wantPage) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: wantTab, page: wantPage },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  // ── Redesign: summary + toolbar ──────────────────────────────────────────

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

  /** Label shown on the active-filter chip. */
  filterLabel(id: string): string {
    const item = this.filterItems(id).find(i => i.value === this.filterValue(id));
    return item ? this.translate.instant(item.labelKey) : '';
  }

  /** Search text inside the open filter menu. */
  menuQuery = '';

  optionLabel(id: string, item: { value: string; labelKey: string }): string {
    if (item.value === 'all') {
      return this.translate.instant(id === 'city' ? 'd3.allBuilds.filters.allCities' : 'd3.allBuilds.filters.allTypes');
    }
    return this.translate.instant(item.labelKey);
  }

  /** Trigger text: the chosen option, or "all cities / all types". */
  ddLabel(id: string): string {
    const item = this.filterItems(id).find(i => i.value === this.filterValue(id));
    return item ? this.optionLabel(id, item) : this.optionLabel(id, { value: 'all', labelKey: '' });
  }

  menuItems(id: string) {
    const q = this.menuQuery.trim().toLowerCase();
    const items = this.filterItems(id);
    return q ? items.filter(i => i.value === 'all' || this.optionLabel(id, i).toLowerCase().includes(q)) : items;
  }

  setFilter(id: string, value: string): void {
    this.onFiltersChange({ ...this.selectedFilters, [id]: value });
    this.activeFilters = { ...this.selectedFilters };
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
      // Fonts change the tab widths once they load.
      document.fonts?.ready.then(() => this.measureThumbs());
    });
    this.placeThumbs();
  }

  ngOnDestroy(): void {
    this.resizeObs?.disconnect();
    this.filterOptionsSub?.unsubscribe();
  }

  private placeThumbs(): void {
    afterNextRender(() => this.measureThumbs(), { injector: this.injector });
  }

  private measureThumbs(): void {
    {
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
  }

  retryLoad(): void {
    this.buildingService.reload();
  }

  /**
   * Cities and types for the filter menus. Each request stands alone: one failing no longer
   * empties the other menu, and a failed refetch keeps the menu it already has (BUG-4515).
   */
  private loadFilterOptions(): void {
    this.filterOptionsSub?.unsubscribe();
    this.filterOptionsSub = forkJoin({
      cities: this.buildingService.getCities().pipe(catchError(() => of(null))),
      types:  this.buildingService.getPropertyTypes().pipe(catchError(() => of(null)))
    }).subscribe({
      next: ({ cities, types }) => {
        this.filterOptions = this.filterOptions.map(filter => {
          if (filter.id === 'city' && cities) {
            // A city is filtered by its name, which is per language: a city picked before a
            // language switch (or kept by the service) stays listed, so the menu still shows
            // what the list is filtered by instead of a false "All cities".
            const picked = this.selectedFilters['city'];
            const keepPicked = !!picked && picked !== 'all' && !cities.includes(picked);
            return {
              ...filter,
              items: [
                { value: 'all', labelKey: 'd3.allBuilds.filters.options.all' },
                ...(keepPicked ? [{ value: picked, labelKey: picked }] : []),
                ...cities.map(city => ({ value: city, labelKey: city }))
              ]
            };
          }
          if (filter.id === 'type' && types) {
            return {
              ...filter,
              items: [
                { value: 'all', labelKey: 'd3.allBuilds.filters.options.all' },
                ...types.map(t => ({ value: String(t.id), labelKey: t.name, iconUrl: t.iconUrl ?? null, iconKey: t.iconKey ?? null }))
              ]
            };
          }
          return filter;
        });
        this.cdr.markForCheck();
      }
    });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  /** BUG-3913: in the server's order — every sort, "highest occupancy" included, is done by the API. */
  get filteredBuildings(): BuildingCardItem[] {
    return this.allBuildings;
  }

  onTabChange(tab: string): void {
    this.activeTab = tab;
    this.buildingService.setTab(tab as BuildingTab);
    this.placeThumbs();
  }

  onSearch(query: string): void {
    query = clampSearch(query);
    this.searchQuery = query;
    this.buildingService.setSearch(query);
  }

  private readonly statusFilterTabs: BuildingTab[] =
    ['draft', 'published', 'new', 'underReview', 'pendingChanges', 'rejected', 'banned'];

  /** Search / city / type narrow the list; status switches the tab and sort only reorders. */
  get hasFilters(): boolean {
    const f = this.selectedFilters;
    return !!(this.searchQuery.trim() || (f['city'] && f['city'] !== 'all') || (f['type'] && f['type'] !== 'all'));
  }

  clearFilters(): void {
    this.onSearch('');
    const reset: Record<string, string> = { ...this.selectedFilters, city: 'all', type: 'all' };
    // A new object each time so the dropdown pills pick up the reset.
    this.activeFilters = reset;
    this.selectedFilters = reset;
    // Not via onFiltersChange: a stale status value there could switch the tab.
    this.buildingService.setFilters({ city: '', propertyTypeId: '', sort: toBuildingSort(reset['sort']) });
  }

  onFiltersChange(filters: Record<string, string>): void {
    this.selectedFilters = filters;

    const statusValue = filters['status'];
    if (this.statusFilterTabs.includes(statusValue as BuildingTab) && statusValue !== this.activeTab) {
      this.onTabChange(statusValue);
    }

    this.buildingService.setFilters({
      city: filters['city'] === 'all' ? '' : filters['city'],
      propertyTypeId: filters['type'] === 'all' ? '' : filters['type'],
      sort: toBuildingSort(filters['sort'])
    });
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode = mode;
    this.placeThumbs();
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    // The pager stays mounted while the page loads (BUG-3046), so without this the view
    // stays at the bottom and the new page's first rows sit above the screen (BUG-4049).
    if (page !== this.currentPage) this.shellScroll?.scrollToTop();
    this.buildingService.goToPage(page);
  }
}
