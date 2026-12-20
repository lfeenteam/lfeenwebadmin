import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  ViewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject } from 'rxjs';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { ADMIN_SEARCH_MAX_LENGTH } from '../../../utils/search-text.util';
export interface BuildFilterOption {
  id: string;
  labelKey: string;
  // iconUrl/iconKey: catalog icon drawn before the label (e.g. property types).
  items: { value: string; labelKey: string; iconUrl?: string | null; iconKey?: string | null }[];
}

@Component({
  selector: 'app-tabs-filter',
  standalone: true,
  imports: [A11yModule, CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, CatalogIconComponent],
  templateUrl: './tabs-filter.component.html',
  styleUrl: './tabs-filter.component.scss'
})
export class TabsFilterComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() activeTab: string = '';
  /** Screen-reader name of the tabs row. Generic by default — the component also serves complaints (BUG-4096). */
  @Input() tabsAriaLabelKey = 'common.filterTabs';
  @Input() searchQuery = '';
  /** Longest search the box (and the server-searched filter menus) accept — the API 400s past it (BUG-3634). */
  @Input() searchMaxLength = ADMIN_SEARCH_MAX_LENGTH;
  @Input() tabs: { id: string; labelKey: string; count?: number | null }[] = [
    { id: 'published', labelKey: 'd3.allBuilds.tabs.published' },
    { id: 'underReview', labelKey: 'd3.allBuilds.tabs.underReview' }
  ];
  @Input() filterOptions: BuildFilterOption[] = [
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
        { value: 'rejected',       labelKey: 'd3.allBuilds.tabs.rejected'        }
      ]
    },
    {
      id: 'city',
      labelKey: 'd3.allBuilds.filters.allCities',
      items: [
        { value: 'all', labelKey: 'd3.allBuilds.filters.options.all' },
        { value: 'riyadh', labelKey: 'd3.allBuilds.filters.options.riyadh' },
        { value: 'jeddah', labelKey: 'd3.allBuilds.filters.options.jeddah' },
        { value: 'dammam', labelKey: 'd3.allBuilds.filters.options.dammam' }
      ]
    },
    {
      id: 'type',
      labelKey: 'd3.allBuilds.filters.allTypes',
      items: [
        { value: 'all', labelKey: 'd3.allBuilds.filters.options.all' },
        { value: 'hotel', labelKey: 'd3.allBuilds.filters.options.hotel' },
        { value: 'apartments', labelKey: 'd3.allBuilds.filters.options.apartments' },
        { value: 'villas', labelKey: 'd3.allBuilds.filters.options.villas' }
      ]
    },
    {
      id: 'sort',
      labelKey: 'd3.allBuilds.filters.newest',
      items: [
        { value: 'newest', labelKey: 'd3.allBuilds.filters.newest' },
        { value: 'oldest', labelKey: 'd3.allBuilds.filters.options.oldest' },
        { value: 'occupancy', labelKey: 'd3.allBuilds.filters.options.occupancyHigh' }
      ]
    }
  ];
  @Input() searchPlaceholder: string = 'd3.allBuilds.filters.searchPlaceholder';
  /** The small "more filters" icon button that opens the mobile bottom sheet — on by
   * default (existing pages rely on it for narrow screens). Pages that already show
   * every filter as its own dropdown pill with no narrow-screen fallback can turn it off. */
  @Input() showMoreFiltersButton = true;

  /** Lets a parent that owns the filter state externally (e.g. resets it via its own
   * "clear filters" button) keep these dropdown pills in sync — optional, other pages
   * that only read `filtersChange` don't need to pass it. */
  @Input() set activeFilters(value: Record<string, string> | undefined) {
    if (value) {
      this.selectedFilters = { ...this.selectedFilters, ...value };
    }
  }

  /** Filter ids whose dropdown is searched on the server: the search box is always shown,
   * the typed term is emitted (debounced) through `filterSearchChange` instead of narrowing
   * the loaded items locally, and the parent replaces `items` with the results. */
  @Input() serverSearchFilterIds: string[] = [];

  /** Server-searched filter ids whose results are still loading — shows "searching…"
   * instead of "no results" while the request is in flight (BUG-3918). */
  @Input() loadingFilterIds: string[] = [];

  @Output() activeTabChange = new EventEmitter<string>();
  @Output() searchQueryChange = new EventEmitter<string>();
  @Output() filtersChange = new EventEmitter<Record<string, string>>();
  @Output() filterSearchChange = new EventEmitter<{ filterId: string; term: string }>();

  private readonly filterSearchInput$ = new Subject<{ filterId: string; term: string }>();

  constructor() {
    this.filterSearchInput$.pipe(
      debounceTime(300),
      distinctUntilChanged((a, b) => a.filterId === b.filterId && a.term === b.term),
      takeUntilDestroyed(),
    ).subscribe(change => this.filterSearchChange.emit(change));
  }

  selectedFilters: Record<string, string> = {
    status: 'all',
    city: 'all',
    type: 'all',
    sort: 'newest'
  };

  filterSearchTerms: Record<string, string> = {};

  mobileFilterOpen = false;

  /** A page can hold two of these filters, so the sheet's aria id is unique per instance. */
  private static nextInstanceId = 0;
  readonly sheetTitleId = `tabs-filter-sheet-title-${++TabsFilterComponent.nextInstanceId}`;

  /** Overflow affordance for the horizontally scrolling tab strip (mobile view):
   * whether there are more tabs hidden past the start / end edge. */
  canScrollStart = false;
  canScrollEnd = false;

  @ViewChild('tabsRow') private tabsRow?: ElementRef<HTMLElement>;
  private tabsResizeObserver?: ResizeObserver;

  ngAfterViewInit(): void {
    const el = this.tabsRow?.nativeElement;
    if (el && typeof ResizeObserver !== 'undefined') {
      this.tabsResizeObserver = new ResizeObserver(() => this.updateTabsScrollState());
      this.tabsResizeObserver.observe(el);
    }
    this.updateTabsScrollState();
  }

  ngOnChanges(): void {
    // Tab list can change (different page passes its own tabs) — re-measure next frame.
    Promise.resolve().then(() => this.updateTabsScrollState());
  }

  ngOnDestroy(): void {
    this.tabsResizeObserver?.disconnect();
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.updateTabsScrollState();
  }

  updateTabsScrollState(): void {
    const el = this.tabsRow?.nativeElement;
    if (!el) {
      return;
    }
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 1) {
      this.canScrollStart = false;
      this.canScrollEnd = false;
      return;
    }
    // Normalise scroll position across LTR/RTL (RTL reports a negative scrollLeft
    // in modern browsers) so the math is direction-agnostic.
    const scrolled = Math.abs(el.scrollLeft);
    this.canScrollStart = scrolled > 1;
    this.canScrollEnd = scrolled < maxScroll - 1;
  }

  scrollTabs(direction: 1 | -1): void {
    const el = this.tabsRow?.nativeElement;
    if (!el) {
      return;
    }
    const isRtl = getComputedStyle(el).direction === 'rtl';
    const amount = el.clientWidth * 0.75 * direction * (isRtl ? -1 : 1);
    el.scrollBy({ left: amount, behavior: 'smooth' });
  }

  isServerSearch(filter: BuildFilterOption): boolean {
    return this.serverSearchFilterIds.includes(filter.id);
  }

  showFilterSearch(filter: BuildFilterOption): boolean {
    return this.isServerSearch(filter) || filter.items.length > 6;
  }

  onFilterSearchInput(filter: BuildFilterOption, value: string): void {
    value = (value ?? '').slice(0, this.searchMaxLength);
    this.filterSearchTerms[filter.id] = value;
    if (this.isServerSearch(filter)) {
      this.filterSearchInput$.next({ filterId: filter.id, term: (value ?? '').trim() });
    }
  }

  getFilteredItems(filter: BuildFilterOption): BuildFilterOption['items'] {
    // Server-searched filters already hold the matching items.
    if (this.isServerSearch(filter)) return filter.items;
    const term = (this.filterSearchTerms[filter.id] ?? '').toLowerCase().trim();
    if (!term) return filter.items;
    return filter.items.filter(item =>
      item.value === 'all' || item.labelKey.toLowerCase().includes(term)
    );
  }

  isFilterLoading(filter: BuildFilterOption): boolean {
    return this.isServerSearch(filter) && this.loadingFilterIds.includes(filter.id);
  }

  /** BUG-3918: a typed search that matches nothing says so, instead of leaving only the
   * "all" entry (which reads as if the menu simply has nothing to pick). */
  showNoFilterResults(filter: BuildFilterOption): boolean {
    if (!(this.filterSearchTerms[filter.id] ?? '').trim()) return false;
    if (this.isFilterLoading(filter)) return false;
    return !this.getFilteredItems(filter).some(item => item.value !== 'all');
  }

  stopPropagation(e: Event): void {
    e.stopPropagation();
  }

  toggleMobileFilter(): void {
    this.mobileFilterOpen = !this.mobileFilterOpen;
  }

  closeMobileFilter(): void {
    this.mobileFilterOpen = false;
  }

  /** BUG-4093: Esc closes the mobile filter sheet. An Esc that a filter menu open over the
   * sheet already handled (mat-menu calls preventDefault) only closes that menu. */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (!this.mobileFilterOpen || event.defaultPrevented) return;
    this.closeMobileFilter();
  }

  selectTab(tab: string): void {
    if (this.activeTab === tab) {
      return;
    }
    this.activeTab = tab;
    this.activeTabChange.emit(tab);
  }

  onSearchInput(value: string): void {
    value = (value ?? '').slice(0, this.searchMaxLength);
    this.searchQuery = value;
    this.searchQueryChange.emit(value);
  }

  getFilterLabelKey(filter: BuildFilterOption): string {
    const selected = this.selectedFilters[filter.id];
    const item = filter.items.find((entry) => entry.value === selected);

    if (!item || item.value === 'all') {
      return filter.labelKey;
    }

    return item.labelKey;
  }

  selectFilterOption(filterId: string, value: string): void {
    this.selectedFilters = { ...this.selectedFilters, [filterId]: value };
    this.filtersChange.emit(this.selectedFilters);
    // A server-searched menu starts from the full list next time it opens (BUG-3918).
    if (this.serverSearchFilterIds.includes(filterId) && (this.filterSearchTerms[filterId] ?? '').trim()) {
      this.filterSearchTerms[filterId] = '';
      this.filterSearchInput$.next({ filterId, term: '' });
    }
  }

  isFilterSelected(filterId: string, value: string): boolean {
    return this.selectedFilters[filterId] === value;
  }
}
