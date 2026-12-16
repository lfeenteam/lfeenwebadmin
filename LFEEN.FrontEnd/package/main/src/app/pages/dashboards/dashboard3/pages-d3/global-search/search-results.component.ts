import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { Observable, Subject, catchError, combineLatest, debounceTime, distinctUntilChanged, map, of, startWith, switchMap } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../services/login/login.service';
import { AdminSearchService, EXPANDED_TAKE, SEARCH_TAKE } from '../../services/admin-search.service';
import { ADMIN_SEARCH_TYPES, AdminSearchItem, AdminSearchResult, AdminSearchType } from '../../interfaces/admin-search.model';
import {
  SEARCH_TYPE_ACCESS,
  SEARCH_TYPE_ICONS,
  isClientComplaint,
  isSubscriptionRequest,
  searchDestination,
} from '../../utils/admin-search-destination';
import { TextPart, cleanSearchQuery, highlightParts } from '../../utils/search-text.util';
import { displayMeta, displayStatus } from '../../utils/admin-search-display';

const MIN_QUERY_LENGTH = 2;

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

interface Loaded<T> {
  status: LoadStatus;
  q: string;
  data: T;
}

interface Row {
  key: string;
  titleParts: TextPart[];
  subtitle: string | null;
  tagKey: string | null;
  status: string | null;
  meta: string | null;
  icon: string;
  commands: string[];
  queryParams: Record<string, string> | undefined;
}

interface TypeSection {
  type: AdminSearchType;
  total: number;
  rows: Row[];
}

/**
 * "All results" for the header search (TAS-2999): /d3/search?q=…&type=…
 * The "All" tab shows the first few of every type; a type's tab lists up to EXPANDED_TAKE of it
 * (the API has no paging — a longer list says so and asks for a narrower search).
 * Rows are real links, so Ctrl-click / middle-click opens them in a new tab.
 */
@Component({
  selector: 'app-d3-search-results',
  standalone: true,
  imports: [CommonModule, RouterModule, TablerIconsModule, TranslateModule, AppPluralPipe],
  templateUrl: './search-results.component.html',
  styleUrl: './search-results.component.scss',
})
export class SearchResultsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly settings = inject(CoreService);
  private readonly login = inject(LoginService);
  private readonly service = inject(AdminSearchService);
  private readonly destroyRef = inject(DestroyRef);

  readonly lang = computed(() => (this.settings.getOptionsSignal()().language === 'en' ? 'en' : 'ar'));
  readonly isRtl = computed(() => this.lang() !== 'en');
  readonly maxRows = EXPANDED_TAKE;
  readonly minLength = MIN_QUERY_LENGTH;

  /** What's in the page's field (the URL follows it after a typing pause). */
  readonly text = signal('');
  /** The query and tab from the URL. */
  readonly q = signal('');
  readonly type = signal<AdminSearchType | null>(null);

  readonly summary = signal<Loaded<AdminSearchResult>>({ status: 'idle', q: '', data: {} });
  readonly detail = signal<Loaded<AdminSearchResult>>({ status: 'idle', q: '', data: {} });
  private readonly retry$ = new Subject<void>();

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      // Cleaned here too: a link (or a pasted URL) may carry an RLM or an emoji.
      const q = cleanSearchQuery(p.get('q'));
      const type = p.get('type') as AdminSearchType | null;
      this.q.set(q);
      this.type.set(type && (ADMIN_SEARCH_TYPES as readonly string[]).includes(type) ? type : null);
      if (cleanSearchQuery(this.text()) !== q) this.text.set(q);
    });

    // Typing in the page's field updates ?q= (and goes back to "All").
    toObservable(this.text)
      .pipe(map(t => cleanSearchQuery(t)), debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(q => {
        if (q === this.q()) return;
        this.router.navigate([], { relativeTo: this.route, queryParams: { q: q || null, type: null }, replaceUrl: true });
      });

    const q$ = toObservable(this.q);
    const retry$ = this.retry$.pipe(startWith(undefined));

    // Every type's first few + totals (the tabs and the "All" tab).
    combineLatest([q$, retry$]).pipe(
      switchMap(([q]) => this.load(q, () => this.service.search(q, SEARCH_TAKE))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(s => this.summary.set(s));

    // The open tab's longer list.
    combineLatest([q$, toObservable(this.type), retry$]).pipe(
      switchMap(([q, type]) => type
        ? this.load(q, () => this.service.search(q, EXPANDED_TAKE, [type]))
        : of<Loaded<AdminSearchResult>>({ status: 'idle', q, data: {} })),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(s => this.detail.set(s));
  }

  private load(q: string, request: () => Observable<AdminSearchResult>): Observable<Loaded<AdminSearchResult>> {
    if (q.length < MIN_QUERY_LENGTH) return of({ status: 'idle', q, data: {} });
    return request().pipe(
      map((data): Loaded<AdminSearchResult> => ({ status: 'ready', q, data })),
      catchError(() => of<Loaded<AdminSearchResult>>({ status: 'error', q, data: {} })),
      startWith<Loaded<AdminSearchResult>>({ status: 'loading', q, data: {} }),
    );
  }

  // ── Content ──

  private allowed(type: AdminSearchType): boolean {
    const access = SEARCH_TYPE_ACCESS[type];
    return !access || canAccessPage(PAGE_ACCESS[access], this.login.permissions(), this.login.sidebar());
  }

  private section(type: AdminSearchType, data: AdminSearchResult): TypeSection | null {
    if (!this.allowed(type)) return null;
    const group = data[type];
    if (!group?.items?.length) return null;
    const rows = group.items
      .map((item, i) => this.toRow(type, item, i))
      .filter((r): r is Row => r !== null);
    if (!rows.length) return null;
    return { type, total: Math.max(group.total ?? 0, rows.length), rows };
  }

  readonly sections = computed<TypeSection[]>(() => {
    const data = this.summary().data;
    return ADMIN_SEARCH_TYPES.map(t => this.section(t, data)).filter((s): s is TypeSection => s !== null);
  });

  readonly totalCount = computed(() => this.sections().reduce((n, s) => n + s.total, 0));

  /** The open tab's list: its longer list once loaded, the summary's few until then. */
  readonly typeSection = computed<TypeSection | null>(() => {
    const type = this.type();
    if (!type) return null;
    return this.section(type, this.detail().data) ?? this.sections().find(s => s.type === type) ?? null;
  });

  readonly status = computed<LoadStatus>(() => {
    const s = this.summary();
    if (this.type() && s.status === 'ready') return this.detail().status === 'error' ? 'error' : s.status;
    return s.status;
  });

  readonly loadingDetail = computed(() => !!this.type() && this.detail().status === 'loading');

  /**
   * The tab that holds the group's single Tab stop: the open type when it has a tab,
   * otherwise "All" (null) — so the tablist is never left without a stop.
   */
  readonly focusTab = computed<AdminSearchType | null>(() => {
    const type = this.type();
    return type && this.sections().some(s => s.type === type) ? type : null;
  });

  private toRow(type: AdminSearchType, item: AdminSearchItem, index: number): Row | null {
    const destination = searchDestination(type, item);
    if (!destination) return null;
    return {
      key: `${type}-${index}`,
      titleParts: highlightParts(item.title?.trim() || '—', this.q()),
      subtitle: item.subtitle?.trim() || null,
      tagKey: type === 'complaints'
        ? (isClientComplaint(item) ? 'd3.globalSearch.kinds.client' : 'd3.globalSearch.kinds.host')
        : type === 'discountCodes'
          ? (isSubscriptionRequest(item) ? 'd3.globalSearch.kinds.request' : 'd3.globalSearch.kinds.code')
          : null,
      status: displayStatus(item),
      meta: displayMeta(item.meta, this.lang()),
      icon: SEARCH_TYPE_ICONS[type],
      commands: ['/', this.lang(), 'd3', ...destination.commands],
      queryParams: destination.queryParams,
    };
  }

  icon(type: AdminSearchType): string {
    return SEARCH_TYPE_ICONS[type];
  }

  fmt(n: number): string {
    return formatLocalizedNumber(n, this.lang());
  }

  // ── Actions ──

  onInput(value: string): void {
    this.text.set(value);
  }

  clear(): void {
    this.text.set('');
  }

  setType(type: AdminSearchType | null): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { type }, queryParamsHandling: 'merge' });
  }

  /**
   * Arrow keys move focus between the tabs (reversed in RTL), Home/End jump to the ends.
   * Enter/Space (the button's own click) opens the focused tab — moving with the arrows
   * doesn't load every type on the way or fill the history.
   */
  onTabsKeydown(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const tabs = Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]'));
    const current = tabs.indexOf(e.target as HTMLElement);
    if (current < 0 || !tabs.length) return;
    const forward = this.isRtl() ? 'ArrowLeft' : 'ArrowRight';
    const back = this.isRtl() ? 'ArrowRight' : 'ArrowLeft';
    let next: number;
    switch (e.key) {
      case forward: next = (current + 1) % tabs.length; break;
      case back: next = (current - 1 + tabs.length) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    e.preventDefault();
    tabs[next].focus();
    tabs[next].scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  retry(): void {
    this.retry$.next();
  }

  /** Opening a result counts as a search worth remembering. */
  remember(): void {
    this.service.remember(this.q());
  }
}
