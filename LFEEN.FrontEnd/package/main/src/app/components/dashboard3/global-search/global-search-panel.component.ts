import { AfterViewInit, Component, DestroyRef, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { CommonModule, LocationStrategy } from '@angular/common';
import { Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subject, catchError, combineLatest, debounceTime, distinctUntilChanged, map, of, startWith, switchMap } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { NavItem, SidebarService } from 'src/app/pages/dashboards/dashboard3/services/sidebar.service';
import { ActivePlatform, PlatformKey } from 'src/app/pages/dashboards/dashboard3/services/platform.service';
import { AdminSearchService, EXPANDED_TAKE } from 'src/app/pages/dashboards/dashboard3/services/admin-search.service';
import {
  ADMIN_SEARCH_TYPES,
  AdminSearchGroup,
  AdminSearchItem,
  AdminSearchResult,
  AdminSearchType,
  RIDE_SEARCH_TYPES,
} from 'src/app/pages/dashboards/dashboard3/interfaces/admin-search.model';
import {
  SEARCH_TYPE_ACCESS,
  SEARCH_TYPE_ICONS,
  SearchDestination,
  isClientComplaint,
  isExactMatch,
  isSubscriptionRequest,
  searchDestination,
} from 'src/app/pages/dashboards/dashboard3/utils/admin-search-destination';
import { TextPart, cleanSearchQuery, highlightParts, normalizeSearchText } from 'src/app/pages/dashboards/dashboard3/utils/search-text.util';
import { displayMeta, displayStatus } from 'src/app/pages/dashboards/dashboard3/utils/admin-search-display';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

/** Fewer characters than this don't reach the server (pages still match from one). */
export const MIN_QUERY_LENGTH = 2;
/** Typing pause before the request goes out; a newer query cancels the one in flight. */
export const SEARCH_DEBOUNCE_MS = 300;
/** Results per type under "All"; a type's own filter shows up to SCOPE_TAKE, then "load more". */
export const ALL_PREVIEW = 3;
export const SCOPE_TAKE = 20;
const MAX_PAGE_RESULTS = 3;
const MAX_SUGGESTED_PAGES = 5;

export type SearchScope = AdminSearchType | 'all';

type SearchStatus = 'idle' | 'loading' | 'ready' | 'error';

interface SearchState {
  status: SearchStatus;
  q: string;
  data: AdminSearchResult;
  /** TAS-3677: the platform the results belong to (Lfeen Ride searches its own trips and captains). */
  platform?: PlatformKey | null;
}

export interface ResultRow {
  /** DOM id — aria-activedescendant points at it. */
  id: string;
  title: string;
  titleParts: TextPart[];
  subtitle: string | null;
  tagKey: string | null;
  status: string | null;
  meta: string | null;
  icon: string;
  /** Where it opens, for Ctrl/⌘+Enter (new tab); null for rows that aren't links. */
  href: string | null;
  open: () => void;
}

/** A group's last line: switch to that type's filter, or load more of it. */
export interface GroupMore {
  id: string;
  kind: 'scope' | 'load';
  type: AdminSearchType;
}

export interface ResultGroup {
  key: string;
  labelKey: string;
  /** Server total; null for local groups (pages, recent, best match). */
  total: number | null;
  rows: ResultRow[];
  more: GroupMore | null;
  /** The recent-searches group can be cleared. */
  clearable?: boolean;
}

export interface ScopeChip {
  scope: SearchScope;
  labelKey: string;
  count: number;
}

/** One keyboard stop. */
interface PanelOption {
  id: string;
  href: string | null;
  run: () => void;
}

const ALL_RESULTS_ID = 'gs-all-results';

/**
 * The header's global search panel (TAS-2999): the list under the header field on wide
 * screens, or the full-screen search on small ones. Dashboard pages are matched locally from
 * the permission-filtered sidebar; everything else comes from GET /api/admin/search.
 * Every result opens the item itself.
 */
@Component({
  selector: 'app-d3-global-search-panel',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, AppPluralPipe],
  host: { '[class.is-dropdown]': "mode() === 'dropdown'", '[class.is-sheet]': "mode() === 'sheet'" },
  templateUrl: './global-search-panel.component.html',
  styleUrl: './global-search-panel.component.scss',
})
export class GlobalSearchPanelComponent implements AfterViewInit {
  /**
   * dropdown: the list under the header field (a CDK overlay) — the field itself is the
   * header's input, which forwards typing and keys here;
   * sheet: full screen on small screens (a MatDialog), with its own field.
   */
  readonly mode = input<'dropdown' | 'sheet'>('sheet');
  /** The host closes the overlay / dialog; also fired right before a result is opened. */
  readonly closeRequest = output<void>();

  private readonly router = inject(Router);
  private readonly locationStrategy = inject(LocationStrategy);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly settings = inject(CoreService);
  private readonly login = inject(LoginService);
  private readonly sidebar = inject(SidebarService);
  private readonly service = inject(AdminSearchService);
  private readonly platform = inject(ActivePlatform);
  private readonly destroyRef = inject(DestroyRef);

  private readonly input = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  readonly lang = computed(() => (this.settings.getOptionsSignal()().language === 'en' ? 'en' : 'ar'));
  readonly isRtl = computed(() => this.lang() !== 'en');
  readonly isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  readonly minLength = MIN_QUERY_LENGTH;

  /** Shared with the header field, which is the input in dropdown mode. */
  readonly query = this.service.lastQuery;
  readonly state = signal<SearchState>({ status: 'idle', q: '', data: {}, platform: this.platform.key() });
  /** The type filter; "all" shows a few of every type. */
  readonly scope = signal<SearchScope>('all');
  /** Longer lists fetched for one type (its filter, or "load more"), for the current query. */
  readonly loaded = signal<Partial<Record<AdminSearchType, AdminSearchGroup>>>({});
  readonly loadingType = signal<AdminSearchType | null>(null);
  readonly activeIndex = signal(0);

  private readonly retry$ = new Subject<void>();

  /** The query as sent: trimmed, Arabic digits as Latin. */
  readonly trimmed = computed(() => cleanSearchQuery(this.query()));

  constructor() {
    combineLatest([
      toObservable(this.trimmed).pipe(debounceTime(SEARCH_DEBOUNCE_MS), distinctUntilChanged()),
      // TAS-3677: switching platform searches again (Ride and Lfeen return different types).
      toObservable(this.platform.key).pipe(distinctUntilChanged()),
      this.retry$.pipe(startWith(undefined)),
    ]).pipe(
      switchMap(([q, platform]): Observable<SearchState> => {
        if (q.length < MIN_QUERY_LENGTH) return of<SearchState>({ status: 'idle', q, data: {}, platform });
        return this.service.search(q).pipe(
          map((data): SearchState => ({ status: 'ready', q, data, platform })),
          catchError(() => of<SearchState>({ status: 'error', q, data: {}, platform })),
          // The previous results stay on screen while the new ones load, so the list doesn't
          // flash — but never another platform's results.
          startWith<SearchState>({
            status: 'loading', q, platform,
            data: this.state().platform === platform ? this.state().data : {},
          }),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(next => {
      if (next.q !== this.state().q || next.platform !== this.state().platform) {
        this.loaded.set({});
        this.scope.set('all');
        this.activeIndex.set(0);
      }
      this.state.set(next);
    });
  }

  ngAfterViewInit(): void {
    if (this.mode() !== 'sheet') return;
    // Typed text from last time is selected, so typing replaces it and arrows keep it.
    setTimeout(() => {
      const el = this.input()?.nativeElement;
      el?.focus();
      el?.select();
    });
  }

  // ── What the admin may see ──

  /** The server's groups this admin may open, in display order, before any slicing. */
  private readonly visibleGroups = computed(() => {
    const { data } = this.state();
    const loaded = this.loaded();
    const permissions = this.login.permissions();
    const sidebar = this.login.sidebar();
    const out: { type: AdminSearchType; total: number; items: { item: AdminSearchItem; destination: SearchDestination }[] }[] = [];
    for (const type of ADMIN_SEARCH_TYPES) {
      const access = SEARCH_TYPE_ACCESS[type];
      if (access && !canAccessPage(PAGE_ACCESS[access], permissions, sidebar)) continue;
      const group = loaded[type] ?? data[type];
      if (!group?.items?.length) continue;
      const items = group.items
        .map(item => ({ item, destination: searchDestination(type, item) }))
        .filter((x): x is { item: AdminSearchItem; destination: SearchDestination } => x.destination !== null);
      if (!items.length) continue;
      out.push({ type, total: Math.max(group.total ?? 0, items.length), items });
    }
    return out;
  });

  /** The admin's own pages, flattened (children under their parent's title). */
  private readonly allPages = computed(() => {
    this.lang(); // titles follow the language
    const pages: { title: string; parent: string | null; link: string; icon: string }[] = [];
    const seen = new Set<string>();
    const visit = (items: NavItem[], parent: string | null) => {
      for (const item of items) {
        if (item.divider) continue;
        const title = item.title || (item.translationKey ? this.translate.instant(item.translationKey) : '');
        if (item.link && title && !seen.has(item.link)) {
          seen.add(item.link);
          pages.push({ title, parent, link: item.link, icon: item.icon || SEARCH_TYPE_ICONS.pages });
        }
        if (item.children?.length) visit(item.children, title || parent);
      }
    };
    // TAS-3677: only the open platform's pages plus the shared ones, as its sidebar shows them.
    const platform = this.platform.key();
    const onPlatform = (item: NavItem) =>
      !platform || item.platform === 'shared' || (item.platform ?? 'lfeen') === platform;
    visit(this.sidebar.sidebarItems().filter(onPlatform), null);
    return pages;
  });

  // ── Panel content ──

  /** Type filters: "All" and each type that has results (only when there's more than one). */
  readonly scopes = computed<ScopeChip[]>(() => {
    const groups = this.visibleGroups();
    if (groups.length < 2) return [];
    return [
      { scope: 'all', labelKey: 'd3.globalSearch.scopeAll', count: groups.reduce((n, g) => n + g.total, 0) },
      ...groups.map(g => ({ scope: g.type, labelKey: `d3.globalSearch.types.${g.type}`, count: g.total })),
    ];
  });

  /** Dashboard pages whose title matches. */
  readonly pageRows = computed<ResultRow[]>(() => {
    const raw = this.query();
    const q = normalizeSearchText(raw);
    if (!q) return [];
    const rows = this.allPages()
      .filter(p => normalizeSearchText(p.title).includes(q))
      .map((p, i) => this.pageRow(p, `gs-page-${i}`, raw));
    return rankByMatch(rows, q).slice(0, MAX_PAGE_RESULTS);
  });

  /** Before anything is typed: recent searches, then the first pages of the admin's menu. */
  private readonly idleGroups = computed<ResultGroup[]>(() => {
    const groups: ResultGroup[] = [];
    const recent = this.service.recent();
    if (recent.length) {
      groups.push({
        key: 'recent',
        labelKey: 'd3.globalSearch.recent',
        total: null,
        more: null,
        clearable: true,
        rows: recent.map((q, i) => ({
          id: `gs-recent-${i}`,
          title: q,
          titleParts: [{ text: q, hit: false }],
          subtitle: null,
          tagKey: null,
          status: null,
          meta: null,
          icon: 'history',
          href: null,
          open: () => this.useRecent(q),
        })),
      });
    }
    const pages = this.allPages().filter(p => p.link !== '/d3/ceo').slice(0, MAX_SUGGESTED_PAGES);
    if (pages.length) {
      groups.push({
        key: 'suggested',
        labelKey: 'd3.globalSearch.suggested',
        total: null,
        more: null,
        rows: pages.map((p, i) => this.pageRow(p, `gs-suggested-${i}`, '')),
      });
    }
    return groups;
  });

  readonly groups = computed<ResultGroup[]>(() => {
    if (!this.query().trim()) return this.idleGroups();

    const q = this.state().q;
    const scope = this.scope();
    const visible = this.visibleGroups();

    // One type's filter: its whole list, then "load more" while the server has more.
    if (scope !== 'all') {
      const g = visible.find(v => v.type === scope);
      if (!g) return [];
      const canLoad = g.total > g.items.length && g.items.length < EXPANDED_TAKE;
      return [{
        key: g.type,
        labelKey: `d3.globalSearch.types.${g.type}`,
        total: g.total,
        rows: g.items.map((x, i) => this.toRow(g.type, x.item, x.destination, i, q)),
        more: canLoad ? { id: `gs-load-${g.type}`, kind: 'load', type: g.type } : null,
      }];
    }

    const groups: ResultGroup[] = [];

    // Exactly what was typed (a booking number, a code, a full name): first, on its own.
    const nq = normalizeSearchText(q);
    let best: { type: AdminSearchType; index: number } | null = null;
    for (const g of visible) {
      const index = g.items.findIndex(x => isExactMatch(x.item, nq));
      if (index >= 0) { best = { type: g.type, index }; break; }
    }
    if (best) {
      const g = visible.find(v => v.type === best!.type)!;
      const x = g.items[best.index];
      groups.push({ key: 'best', labelKey: 'd3.globalSearch.best', total: null, more: null, rows: [this.toRow(g.type, x.item, x.destination, best.index, q, 'gs-best')] });
    }

    const pages = this.pageRows();
    if (pages.length) groups.push({ key: 'pages', labelKey: 'd3.globalSearch.types.pages', total: null, rows: pages, more: null });

    for (const g of visible) {
      const rows = g.items
        .map((x, i) => ({ x, i }))
        .filter(({ i }) => !(best && best.type === g.type && best.index === i))
        .slice(0, ALL_PREVIEW)
        .map(({ x, i }) => this.toRow(g.type, x.item, x.destination, i, q));
      if (!rows.length) continue;
      const shown = rows.length + (best?.type === g.type ? 1 : 0);
      groups.push({
        key: g.type,
        labelKey: `d3.globalSearch.types.${g.type}`,
        total: g.total,
        rows,
        more: g.total > shown ? { id: `gs-scope-${g.type}`, kind: 'scope', type: g.type } : null,
      });
    }
    return groups;
  });

  /** Server results found for this query (pages and recent searches not counted). */
  readonly resultCount = computed(() => this.visibleGroups().reduce((n, g) => n + g.total, 0));

  /** "See all results" — the results page; offered once the server found something. */
  readonly showAllResults = computed(() => this.hasQuery() && this.resultCount() > 0);
  readonly allResultsId = ALL_RESULTS_ID;

  readonly options = computed<PanelOption[]>(() => {
    const options: PanelOption[] = [];
    for (const group of this.groups()) {
      for (const row of group.rows) options.push({ id: row.id, href: row.href, run: row.open });
      if (group.more) {
        const more = group.more;
        options.push({ id: more.id, href: null, run: () => this.runMore(more) });
      }
    }
    if (this.showAllResults()) {
      options.push({ id: ALL_RESULTS_ID, href: this.resultsHref(), run: () => this.openResultsPage() });
    }
    return options;
  });

  readonly activeId = computed(() => {
    const options = this.options();
    if (!options.length) return null;
    return options[Math.min(this.activeIndex(), options.length - 1)].id;
  });

  readonly hasQuery = computed(() => !!this.query().trim());

  /** The server answer for what's in the box has arrived (not a stale or pending one). */
  readonly settled = computed(() => {
    const s = this.state();
    if (s.q !== this.trimmed()) return false;
    // Typed only emoji / invisible marks: nothing searchable, so nothing to wait for.
    return s.status === 'ready' || s.status === 'error' || (this.hasQuery() && !this.trimmed());
  });

  readonly showError = computed(() => this.settled() && this.state().status === 'error');

  /** TAS-3677: the Ride service didn't answer (`failed`), unlike a type withheld for lack of permission (null). */
  readonly rideUnavailable = computed(() => {
    const { status, data } = this.state();
    return this.settled() && status === 'ready' && RIDE_SEARCH_TYPES.some(type => !!data[type]?.failed);
  });

  /** Nothing matched, neither a page nor anything on the server. */
  readonly noResults = computed(() =>
    this.settled() && (this.state().status === 'ready' || !this.trimmed()) && !this.groups().length);

  readonly tooShort = computed(() => {
    const len = this.trimmed().length;
    return len > 0 && len < MIN_QUERY_LENGTH;
  });

  /** First load for this query and nothing from the server to show yet — skeleton rows. */
  readonly showSkeleton = computed(() =>
    this.hasQuery() && !this.tooShort() && !this.settled() && !this.visibleGroups().length);

  // ── Rows ──

  private pageRow(page: { title: string; parent: string | null; link: string; icon: string }, id: string, q: string): ResultRow {
    return {
      id,
      title: page.title,
      titleParts: highlightParts(page.title, q),
      subtitle: page.parent,
      tagKey: null,
      status: null,
      meta: null,
      icon: page.icon,
      href: this.locationStrategy.prepareExternalUrl(`/${this.lang()}${page.link}`),
      open: () => this.openLink(page.link),
    };
  }

  private toRow(type: AdminSearchType, item: AdminSearchItem, destination: SearchDestination, index: number, q: string, id?: string): ResultRow {
    const title = item.title?.trim() || '—';
    return {
      id: id ?? `gs-${type}-${index}`,
      title,
      titleParts: highlightParts(title, q),
      subtitle: item.subtitle?.trim() || null,
      tagKey: this.tagKey(type, item),
      status: displayStatus(item),
      meta: displayMeta(item.meta, this.lang()),
      icon: SEARCH_TYPE_ICONS[type],
      href: this.hrefOf(destination),
      open: () => this.openDestination(destination),
    };
  }

  private tagKey(type: AdminSearchType, item: AdminSearchItem): string | null {
    if (type === 'complaints') return isClientComplaint(item) ? 'd3.globalSearch.kinds.client' : 'd3.globalSearch.kinds.host';
    if (type === 'discountCodes') return isSubscriptionRequest(item) ? 'd3.globalSearch.kinds.request' : 'd3.globalSearch.kinds.code';
    return null;
  }

  fmt(n: number): string {
    return formatLocalizedNumber(n, this.lang());
  }

  typeLabel(type: AdminSearchType): string {
    return this.translate.instant(`d3.globalSearch.types.${type}`);
  }

  // ── Actions ──

  onInput(value: string): void {
    this.query.set(value);
  }

  clear(): void {
    this.onInput('');
    this.activeIndex.set(0);
    this.input()?.nativeElement.focus();
  }

  clearRecent(): void {
    this.service.clearRecent();
    this.activeIndex.set(0);
    this.input()?.nativeElement.focus();
  }

  /** Dropdown: a click inside the list must not take focus away from the header field. */
  keepFieldFocus(event: MouseEvent): void {
    if (this.mode() === 'dropdown') event.preventDefault();
  }

  private useRecent(q: string): void {
    this.onInput(q);
    this.activeIndex.set(0);
    this.input()?.nativeElement.focus();
  }

  retry(): void {
    this.retry$.next();
  }

  setScope(scope: SearchScope): void {
    if (scope === this.scope()) return;
    this.scope.set(scope);
    this.activeIndex.set(0);
    if (scope === 'all') return;
    const g = this.visibleGroups().find(v => v.type === scope);
    // The first request brought only a few of this type — fetch a proper list of it.
    if (g && g.total > g.items.length && !this.loaded()[scope]) this.loadType(scope, SCOPE_TAKE);
  }

  private cycleScope(step: 1 | -1): boolean {
    const scopes = this.scopes();
    if (scopes.length < 2) return false;
    const at = scopes.findIndex(s => s.scope === this.scope());
    this.setScope(scopes[(at + step + scopes.length) % scopes.length].scope);
    return true;
  }

  private runMore(more: GroupMore): void {
    if (more.kind === 'scope') this.setScope(more.type);
    else this.loadType(more.type, EXPANDED_TAKE);
  }

  private loadType(type: AdminSearchType, take: number): void {
    const q = this.state().q;
    if (!q || this.loadingType()) return;
    this.loadingType.set(type);
    this.service.search(q, take, [type])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => {
          this.loadingType.set(null);
          // A newer query came back meanwhile — these results belong to the old one.
          if (this.state().q !== q) return;
          const group = data[type];
          if (group) this.loaded.update(l => ({ ...l, [type]: group }));
        },
        error: () => {
          this.loadingType.set(null);
          this.toastr.error(this.translate.instant('d3.globalSearch.error'));
        },
      });
  }

  /**
   * Keys from the field (the header's in dropdown mode). Returns whether the key was used,
   * so the header field knows whether Tab should leave it.
   */
  onKeydown(event: KeyboardEvent): boolean {
    const count = this.options().length;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!count) return false;
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const current = Math.min(this.activeIndex(), count - 1);
        this.activeIndex.set((current + step + count) % count);
        this.scrollActiveIntoView();
        return true;
      }
      case 'Enter': {
        if (event.isComposing || !count) return false;
        event.preventDefault();
        const option = this.options()[Math.min(this.activeIndex(), count - 1)];
        if ((event.ctrlKey || event.metaKey) && option.href) this.openInNewTab(option.href);
        else option.run();
        return true;
      }
      case 'Tab': {
        if (!this.cycleScope(event.shiftKey ? -1 : 1)) return false;
        event.preventDefault();
        return true;
      }
    }
    return false;
  }

  /**
   * The sheet's own field. onKeydown's result is meant for the header field only: returned
   * from a template listener, false makes Angular cancel the key, so nothing could be typed.
   */
  onFieldKeydown(event: KeyboardEvent): void {
    this.onKeydown(event);
  }

  hover(id: string): void {
    const index = this.options().findIndex(o => o.id === id);
    if (index >= 0 && index !== this.activeIndex()) this.activeIndex.set(index);
  }

  run(id: string, event?: MouseEvent): void {
    const option = this.options().find(o => o.id === id);
    if (!option) return;
    if (event && (event.ctrlKey || event.metaKey) && option.href) this.openInNewTab(option.href);
    else option.run();
  }

  close(): void {
    this.closeRequest.emit();
  }

  private scrollActiveIntoView(): void {
    const id = this.activeId();
    if (!id) return;
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'nearest' }));
  }

  private hrefOf(destination: SearchDestination): string {
    const tree = this.router.createUrlTree(['/', this.lang(), 'd3', ...destination.commands], { queryParams: destination.queryParams });
    return this.locationStrategy.prepareExternalUrl(this.router.serializeUrl(tree));
  }

  private resultsHref(): string {
    const tree = this.router.createUrlTree(['/', this.lang(), 'd3', 'search'], { queryParams: this.resultsParams() });
    return this.locationStrategy.prepareExternalUrl(this.router.serializeUrl(tree));
  }

  private resultsParams(): Record<string, string> {
    const scope = this.scope();
    return scope === 'all' ? { q: this.trimmed() } : { q: this.trimmed(), type: scope };
  }

  private openInNewTab(href: string): void {
    this.service.remember(this.query());
    window.open(href, '_blank', 'noopener');
  }

  private openDestination(destination: SearchDestination): void {
    this.service.remember(this.query());
    this.closeRequest.emit();
    this.router.navigate(['/', this.lang(), 'd3', ...destination.commands], {
      queryParams: destination.queryParams,
    });
  }

  private openLink(link: string): void {
    if (this.query().trim()) this.service.remember(this.query());
    this.closeRequest.emit();
    this.router.navigateByUrl(`/${this.lang()}${link}`);
  }

  private openResultsPage(): void {
    this.service.remember(this.query());
    this.closeRequest.emit();
    this.router.navigate(['/', this.lang(), 'd3', 'search'], { queryParams: this.resultsParams() });
  }
}

/** Exact title first, then titles starting with the query, then the rest (stable). */
function rankByMatch(rows: ResultRow[], q: string): ResultRow[] {
  const rank = (row: ResultRow) => {
    const title = normalizeSearchText(row.title);
    return title === q ? 0 : title.startsWith(q) ? 1 : 2;
  };
  return rows.map((row, i) => ({ row, i, r: rank(row) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(x => x.row);
}
