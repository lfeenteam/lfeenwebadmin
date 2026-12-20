import { Component, DestroyRef, ElementRef, HostListener, OnInit, QueryList, ViewChildren, afterNextRender, inject, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, Subscription, debounceTime, distinctUntilChanged } from 'rxjs';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { AdditionalConditionsReviewComponent } from 'src/app/components/dashboard3/additional-conditions-review/additional-conditions-review.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { AdditionalConditionsService } from '../../services/additional-conditions.service';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import { AdditionalConditionListResult, AdditionalConditionScope, AdminAdditionalCondition } from '../../interfaces/additional-condition.model';
import { LoginService } from '../../services/login/login.service';
import { PAGE_ACCESS, PageAccessRule, canAccessPage } from 'src/app/guards/page-access';
import { ScrollHintDirective } from '../../directives/scroll-hint.directive';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

const PAGE_SIZE = 20;

// Each tab lists /api/{accounts|properties|units}/additional-conditions, which needs
// that module's access — a tab the admin can't read would only show a 403 (BUG-2739).
const DEFAULT_TAB_PRIORITY: AdditionalConditionScope[] = ['property', 'account', 'unit'];
const SCOPE_ACCESS: Record<AdditionalConditionScope, PageAccessRule> = {
  account:  PAGE_ACCESS.accounts,
  property: PAGE_ACCESS.buildings,
  unit:     PAGE_ACCESS.units
};

type ConditionsView = 'pending' | 'approved' | 'rejected';

const STATUS_FILTER: Record<ConditionsView, 'Pending' | 'Approved' | 'Rejected'> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected'
};

// "بانتظار المراجعة" queue for additional conditions (doc section 10, item 10):
// one tab per level, each listing status=Pending (new conditions + pending edits,
// oldest edit first). Decisions are taken inline; a decided row leaves the queue.
// The "all" view lists every condition of the level whatever its status.
@Component({
  selector: 'app-additional-conditions-pending',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule, TablerIconsModule, AdditionalConditionsReviewComponent, DashboardEmptyComponent, ScrollHintDirective, RovingFocusDirective],
  templateUrl: './additional-conditions-pending.component.html',
  styleUrl: './additional-conditions-pending.component.scss'
})
export class AdditionalConditionsPendingComponent implements OnInit {
  private service = inject(AdditionalConditionsService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private login = inject(LoginService);

  readonly views: ConditionsView[] = ['pending', 'approved', 'rejected'];
  /** Status totals of the active level, from the list response (null until known). */
  summary: Record<ConditionsView, number> | null = null;
  activeView: ConditionsView = 'pending';
  // Display order stays account → property → unit; the property tab is still the default
  // when the admin can open it. Should none match (page reached through another
  // permission), every tab is kept and the API's answer decides.
  readonly tabs: AdditionalConditionScope[] = this.allowedTabs();
  private readonly defaultTab: AdditionalConditionScope = DEFAULT_TAB_PRIORITY.find(s => this.tabs.includes(s)) ?? 'property';
  activeTab: AdditionalConditionScope = this.defaultTab;
  counts: Record<AdditionalConditionScope, number | null> = { account: null, property: null, unit: null };

  items: AdminAdditionalCondition[] = [];
  search = '';
  /** The API rejects a longer search with a 400 (BUG-3872). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  pageNumber = 1;
  hasNextPage = false;
  isLoading = false;
  isError = false;

  private search$ = new Subject<string>();
  /** The list request in flight — a newer load cancels it, so a late reply can't overwrite (BUG-3376). */
  private loadSub?: Subscription;

  // Sliding thumb under the active level tab (measured, so it fits any label width / RTL).
  @ViewChildren('tabBtn') private tabBtns!: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;

  constructor() {
    afterNextRender(() => {
      this.observeTabs();
      this.moveThumb();
      this.tabBtns?.changes.subscribe(() => this.observeTabs());
    });
    inject(DestroyRef).onDestroy(() => this.tabsObserver?.disconnect());
  }

  private readonly thumbZone = inject(NgZone);

  private tabsObserver?: ResizeObserver;


  /** Watches every tab's size so the thumb always matches the active tab. */

  private observeTabs() {

    this.tabsObserver?.disconnect();

    if (typeof ResizeObserver === 'undefined') return;

    this.tabsObserver = new ResizeObserver(() => this.thumbZone.run(() => this.moveThumb()));

    this.tabBtns?.forEach((b) => this.tabsObserver!.observe(b.nativeElement));

    // The bar too: a tab can move (another one grew) without its own size changing.

    const bar = this.tabBtns?.first?.nativeElement.parentElement;

    if (bar) this.tabsObserver.observe(bar);

  }


  @HostListener('window:resize')
  moveThumb(): void {
    const btn = this.tabBtns?.get(this.tabs.indexOf(this.activeTab))?.nativeElement;
    if (!btn) return;
    const first = !this.thumb;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
    if (first) {
      // Tab widths change once the web font is in: measure again (still without sliding).
      document.fonts?.ready.then(() => this.moveThumb());
    }
  }

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // BUG-3941: the level badges follow the search like the summary card does.
        // The old numbers stay until the new ones land — blanking them would resize
        // the tabs and make the thumb slide on every keystroke.
        this.loadCounts();
        this.load();
      });

    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { this.load(); setTimeout(() => this.moveThumb()); });

    // BUG-3952: the status view and the level live in the URL (?view=approved&scope=unit) so a
    // copied link opens on them. Followed (not read once) since the side menu reuses this page
    // when only the query changes; the first emission (synchronous) only sets the state.
    let first = true;
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => { this.applyUrl(q, first); first = false; });

    this.loadCounts();
    this.load();
  }

  /** The view/level last read from or written to the URL — skips the echo of our own writes. */
  private urlKey = '';

  private applyUrl(q: ParamMap, first: boolean): void {
    const v = q.get('view') as ConditionsView;
    const view = this.views.includes(v) ? v : 'pending';
    const s = q.get('scope') as AdditionalConditionScope;
    const scope = this.tabs.includes(s) ? s : this.defaultTab;
    const key = `${view}:${scope}`;
    if (key === this.urlKey) return;
    this.urlKey = key;
    const viewChanged = view !== this.activeView;
    const scopeChanged = scope !== this.activeTab;
    this.activeView = view;
    this.activeTab = scope;
    if (first || (!viewChanged && !scopeChanged)) return;
    this.summary = null;
    if (viewChanged) {
      this.counts = { account: null, property: null, unit: null };
      this.loadCounts();
    }
    this.load();
    setTimeout(() => this.moveThumb());
  }

  /** Writes the view and level to the URL — defaults stay out of it. */
  private syncUrl(): void {
    this.urlKey = `${this.activeView}:${this.activeTab}`;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        view: this.activeView === 'pending' ? null : this.activeView,
        scope: this.activeTab === this.defaultTab ? null : this.activeTab,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private allowedTabs(): AdditionalConditionScope[] {
    const ordered: AdditionalConditionScope[] = ['account', 'property', 'unit'];
    const permissions = this.login.permissions();
    const sidebar = this.login.sidebar();
    const allowed = ordered.filter(s => canAccessPage(SCOPE_ACCESS[s], permissions, sidebar));
    return allowed.length ? allowed : ordered;
  }

  setView(view: ConditionsView): void {
    // The thumb slides only when the user changes tab.
    this.thumbReady = true;
    if (view === this.activeView) return;
    this.activeView = view;
    this.syncUrl();
    this.counts = { account: null, property: null, unit: null };
    this.loadCounts();
    this.load();
  }

  setTab(tab: AdditionalConditionScope): void {
    // The thumb slides only when the user changes tab.
    this.thumbReady = true;
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    this.syncUrl();
    this.summary = null;
    this.moveThumb();
    this.load();
  }

  private get statusFilter(): 'Pending' | 'Approved' | 'Rejected' {
    return STATUS_FILTER[this.activeView];
  }

  get summaryTotal(): number {
    return this.summary ? this.summary.pending + this.summary.approved + this.summary.rejected : 0;
  }

  onSearch(value: string): void {
    value = clampSearch(value);
    this.search = value;
    this.search$.next(value.trim());
  }

  /** "Clear search" on the no-results state — reloads through the same debounced stream. */
  clearSearch(): void {
    this.search = '';
    this.search$.next('');
  }

  load(append = false): void {
    const scope = this.activeTab;
    const view = this.activeView;
    // The search as sent: the reply is judged by it, not by what the box holds when it lands.
    const search = this.search.trim();
    // Cancel the previous request (older search, "load more", other tab) before sending this one.
    this.loadSub?.unsubscribe();
    this.pageNumber = append ? this.pageNumber + 1 : 1;
    this.isLoading = true;
    this.isError = false;
    this.loadSub = this.service.list(scope, {
      status: this.statusFilter,
      search: search || undefined,
      pageNumber: this.pageNumber,
      pageSize: PAGE_SIZE
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        if (scope !== this.activeTab || view !== this.activeView) return;
        this.items = append ? [...this.items, ...res.items] : res.items;
        this.hasNextPage = res.hasNextPage;
        // The tab's badge follows the same search as the summary card (BUG-3941).
        this.counts[scope] = this.countFrom(res);
        if (res.stats) {
          this.summary = {
            pending: res.stats.awaitingReview ?? 0,
            approved: res.stats.approved ?? 0,
            rejected: res.stats.rejected ?? 0
          };
        }
        this.isLoading = false;
        setTimeout(() => this.moveThumb());
      },
      error: () => {
        if (scope !== this.activeTab || view !== this.activeView) return;
        this.isLoading = false;
        setTimeout(() => this.moveThumb());
        this.isError = true;
        this.toastr.error(this.translate.instant('d3.toast.errorOp'));
      }
    });
  }

  /** Badges of the other levels, with the current search (BUG-3941). */
  private loadCounts(): void {
    const view = this.activeView;
    const search = this.search.trim();
    // A reply for an older view or search must not overwrite a newer one.
    const current = () => view === this.activeView && search === this.search.trim();
    this.tabs.filter(t => t !== this.activeTab).forEach(scope => {
      this.service.list(scope, { status: this.statusFilter, search: search || undefined, pageNumber: 1, pageSize: 1 })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (res) => { if (current()) this.counts[scope] = this.countFrom(res); setTimeout(() => this.moveThumb()); },
          error: () => { if (current()) this.counts[scope] = null; }
        });
    });
  }

  private countFrom(res: AdditionalConditionListResult): number {
    return this.activeView === 'pending' ? res.stats?.awaitingReview ?? res.totalCount : res.totalCount;
  }

  // A decided row leaves the list when its new status no longer matches the view
  // (e.g. approved in the pending view, or an approved one rejected).
  onDecided(condition: AdminAdditionalCondition): void {
    const now: ConditionsView | null = condition.decision === 'Approved' ? 'approved'
      : condition.decision === 'Rejected' ? 'rejected' : null;
    if (!now || now === this.activeView) return;
    this.items = this.items.filter(c => c.id !== condition.id);
    const count = this.counts[this.activeTab];
    if (count) this.counts[this.activeTab] = count - 1;
    if (this.summary) {
      this.summary = { ...this.summary, [this.activeView]: Math.max(0, this.summary[this.activeView] - 1), [now]: this.summary[now] + 1 };
    }
  }

  openTarget(c: AdminAdditionalCondition): void {
    const lang = this.translate.currentLang || 'ar';
    let segments: (string | number)[] | null = null;
    if (this.activeTab === 'account' && c.accountId) {
      segments = ['account-management', 'review', c.accountId];
    } else if (this.activeTab === 'property' && c.propertyId) {
      segments = ['build-review', c.propertyId];
    } else if (this.activeTab === 'unit' && c.unitId) {
      segments = c.propertyId ? ['unit-review', c.propertyId, c.unitId, 'terms'] : ['units'];
    }
    if (segments) {
      this.router.navigate([lang, 'd3', ...segments], this.activeTab === 'property' ? { queryParams: { section: 'terms' } } : {});
    }
  }
}
