import { Component, DestroyRef, ElementRef, HostListener, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Observable, Subject, Subscription, catchError, debounceTime, distinctUntilChanged, forkJoin, map, of } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { isForbiddenError } from '../../../utils/transport-error.util';
import { LpNavComponent } from '../lp-nav/lp-nav.component';
import {
  MERCHANT_STATUSES, MerchantDocsSummary, MerchantStatus, PayClient, PayMerchant, documentTypeKey, isMerchantStatus,
  isModuleOff, lpDate, merchantDocsSummary, merchantMatches, merchantName, shortKey,
} from '../lfeen-payments.model';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

const PAGE_SIZE = 20;

/** Words that open many merchant names and so tell nobody apart in the avatar. */
const GENERIC_NAME_WORDS = new Set([
  'متجر', 'مطعم', 'مقهى', 'كافيه', 'مخبز', 'محل', 'محلات', 'شركة', 'مؤسسة', 'مجموعة', 'صيدلية', 'سوبرماركت', 'بقالة', 'معرض', 'مركز',
  'al', 'the', 'store', 'shop', 'restaurant', 'cafe', 'café', 'bakery', 'company', 'co', 'est',
]);

interface SystemOption {
  id: string;
  label: string;
  live: boolean | null;
  /** null when the count isn't known (server pages). */
  count: number | null;
}

/**
 * TAS-3055 — merchants the connected systems registered (contract §4.1).
 * v2: one page at a time from the server (pageNumber, status, search, client); the status chip
 * counts come from pageSize=1 requests that read only totalCount, and the "awaiting review"
 * callout from one more over all merchants. If the API still answers the v1 array, the list
 * falls back to filtering everything here (`mode = 'local'`). Filters live in the URL so Back
 * from a merchant lands on the same list.
 */
@Component({
  selector: 'app-lp-merchants-list',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent,
    AppPluralPipe, LpNavComponent, RovingFocusDirective],
  templateUrl: './merchants-list.component.html',
  styleUrl: './merchants-list.component.scss',
})
export class LpMerchantsListComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private rowLinks = inject(RowLinkService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);

  readonly statuses = MERCHANT_STATUSES;

  status: MerchantStatus | '' = '';
  clientKey = '';
  search = '';
  currentPage = 1;
  systemOpen = false;

  all: PayMerchant[] = [];
  /** Connected systems by id — for names; empty when they can't be read. */
  clients = new Map<string, PayClient>();
  loading = false;
  loadError: 'error' | 'forbidden' | 'off' | null = null;

  /** 'server' once the API answered a page (v2); 'local' when it answered the v1 array. */
  mode: 'server' | 'local' | null = null;
  private pageRows: PayMerchant[] = [];
  private serverTotal = 0;
  private serverPages = 0;
  /** Chip counts for the current search + system ('' = all); null until known. */
  private counts: Record<string, number | null> = {};
  private pendingAll: number | null = null;
  private allCount: number | null = null;
  private countsSub?: Subscription;

  private search$ = new Subject<string>();
  private loadSub?: Subscription;
  private loaded = false;
  private urlKey: string | null = null;
  /** Docs summary per merchant id, rebuilt on each load. */
  private summaries = new Map<string, MerchantDocsSummary>();

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.currentPage = 1;
        this.syncUrl();
      });

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.applyUrl(q));

    this.loadClients();
  }

  private loadClients(): void {
    // Names for the "system" column and filter. Not a blocker: short ids are shown without it.
    this.service.clients().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => (this.clients = new Map(list.map(c => [c.id, c]))),
      error: () => { /* keep the short ids */ },
    });
  }

  private applyUrl(q: ParamMap): void {
    const s = q.get('status');
    const status: MerchantStatus | '' = isMerchantStatus(s) ? s : '';
    const clientKey = q.get('system') ?? '';
    const search = q.get('search') ?? '';
    // A fraction, negative or non-number page would reach the API as an invalid pageNumber.
    const n = Number(q.get('page'));
    const page = Number.isInteger(n) && n >= 1 ? n : 1;
    const key = JSON.stringify([status, clientKey, search.trim(), page]);
    if (key === this.urlKey) return;
    this.urlKey = key;
    this.status = status;
    this.clientKey = clientKey;
    this.search = search;
    this.currentPage = page;
    // Server pages: every URL change is a new request. Local: the first load holds everything.
    if (this.mode === 'server' || (!this.loaded && !this.loading)) this.load();
  }

  private syncUrl(): void {
    const search = this.search.trim();
    this.urlKey = JSON.stringify([this.status, this.clientKey, search, this.currentPage]);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        status: this.status || null,
        system: this.clientKey || null,
        search: search || null,
        page: this.currentPage > 1 ? this.currentPage : null,
      },
      replaceUrl: true,
    });
    // Our own navigation is skipped by applyUrl (same key), so a server page is fetched here.
    if (this.mode === 'server') this.load();
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    // Local mode already holds every merchant: refetch the v1 array as before.
    const request: Observable<{ legacy: boolean; items: PayMerchant[]; totalCount: number; totalPages: number }> = this.mode === 'local'
      ? this.service.merchants(null).pipe(map(list => ({ legacy: true, items: list ?? [], totalCount: list?.length ?? 0, totalPages: 1 })))
      : this.service.merchantsPage({
          pageNumber: this.currentPage, pageSize: PAGE_SIZE, search: this.search, client: this.clientKey || null,
          status: this.status ? [this.status] : [],
        });
    this.loadSub = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.loaded = true;
        this.loading = false;
        if (p.legacy) {
          this.mode = 'local';
          this.all = p.items;
          this.summaries = new Map(this.all.map(m => [m.id, merchantDocsSummary(m)]));
          if (this.currentPage > this.totalPages) {
            this.currentPage = this.totalPages;
            this.syncUrl();
          }
          return;
        }
        this.mode = 'server';
        this.pageRows = p.items;
        this.serverTotal = p.totalCount;
        this.serverPages = p.totalPages;
        this.summaries = new Map(p.items.map(m => [m.id, merchantDocsSummary(m)]));
        this.loadCounts();
        // A page past the end (merchants removed since): go to the last one.
        if (!p.items.length && this.currentPage > 1 && p.totalPages > 0) {
          this.currentPage = p.totalPages;
          this.syncUrl();
        }
      },
      error: err => {
        this.loading = false;
        this.loaded = false;
        this.all = [];
        this.pageRows = [];
        // BUG-3835: no count, total or "awaiting review" from an earlier answer next to the error.
        this.countsSub?.unsubscribe();
        this.counts = {};
        this.serverTotal = 0;
        this.serverPages = 0;
        this.pendingAll = null;
        this.allCount = null;
        this.loadError = isModuleOff(err) ? 'off' : isForbiddenError(err) ? 'forbidden' : 'error';
      },
    });
  }

  /** totalCount of one filter combination (pageSize=1), or null when it can't be read. */
  private countOf(status: string, scoped: boolean): Observable<number | null> {
    return this.service.merchantsPage({
      pageNumber: 1, pageSize: 1, status: status ? [status] : [],
      search: scoped ? this.search : null, client: scoped ? this.clientKey || null : null,
    }).pipe(map(p => (p.legacy ? null : p.totalCount)), catchError(() => of(null)));
  }

  /** The chip counts follow the search and system; the callout and "all systems" count everything. */
  private loadCounts(): void {
    this.countsSub?.unsubscribe();
    const keys = ['', ...MERCHANT_STATUSES];
    this.countsSub = forkJoin({
      scoped: forkJoin(keys.map(s => this.countOf(s, true))),
      pending: this.countOf('pending_review', false),
      all: this.countOf('', false),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(r => {
      this.counts = Object.fromEntries(keys.map((k, i) => [k, r.scoped[i]]));
      this.pendingAll = r.pending;
      this.allCount = r.all;
    });
  }

  refresh(): void {
    this.load();
    this.loadClients();
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  /** Merchants of the chosen system matching the search — what the status chips count. */
  private get scoped(): PayMerchant[] {
    return this.all.filter(m => (!this.clientKey || m.clientKey === this.clientKey) && merchantMatches(m, this.search));
  }

  get filtered(): PayMerchant[] {
    const scoped = this.scoped;
    return this.status ? scoped.filter(m => m.status === this.status) : scoped;
  }

  /**
   * null while a server count is loading or couldn't be read — and before the first answer or
   * after a failed load, when an empty list would otherwise count as 0 (BUG-3835).
   */
  statusCount(s: MerchantStatus | ''): number | null {
    if (this.loadError || !this.loaded) return null;
    if (this.mode === 'server') return this.counts[s] ?? null;
    const scoped = this.scoped;
    return s ? scoped.filter(m => m.status === s).length : scoped.length;
  }

  countLabel(s: MerchantStatus | ''): string {
    const n = this.statusCount(s);
    return n == null ? '—' : this.num(n);
  }

  /** Over the whole list, whatever the filters — for the "awaiting review" callout. */
  get pendingTotal(): number {
    if (this.mode === 'server') return this.pendingAll ?? 0;
    return this.all.filter(m => m.status === 'pending_review').length;
  }

  get rows(): PayMerchant[] {
    if (this.mode === 'server') return this.pageRows;
    const start = (this.currentPage - 1) * PAGE_SIZE;
    return this.filtered.slice(start, start + PAGE_SIZE);
  }

  get totalPages(): number {
    if (this.mode === 'server') return Math.max(1, this.serverPages);
    return Math.max(1, Math.ceil(this.filtered.length / PAGE_SIZE));
  }

  /** The total for the footer: what the filters match. */
  get shownTotal(): number {
    return this.mode === 'server' ? this.serverTotal : this.filtered.length;
  }

  /** Every merchant, whatever the filters (the "all systems" option); null when unknown. */
  get grandTotal(): number | null {
    return this.mode === 'server' ? this.allCount : this.all.length;
  }

  get hasData(): boolean {
    return this.mode === 'server' ? this.pageRows.length > 0 : this.all.length > 0;
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  get hasFilters(): boolean {
    return !!(this.status || this.clientKey || this.search.trim());
  }

  /** The 500 cap of contract v1 — say so instead of pretending the list is complete. */
  get capped(): boolean {
    return this.mode === 'local' && this.all.length >= 500;
  }

  /** Systems for the filter: every known one, plus any id seen on a merchant, with counts. */
  get systemOptions(): SystemOption[] {
    const ids = new Set<string>([...this.clients.keys()]);
    this.all.forEach(m => m.clientKey && ids.add(m.clientKey));
    if (this.clientKey) ids.add(this.clientKey);
    return [...ids]
      .map(id => ({
        id,
        label: this.systemName(id),
        live: this.clients.has(id) ? !!this.clients.get(id)?.liveMode : null,
        // Server pages hold one page only: no per-system count rather than a wrong one.
        count: this.mode === 'server' ? null : this.all.filter(m => m.clientKey === id).length,
      }))
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label));
  }

  get systemLabel(): string {
    return this.clientKey ? this.systemName(this.clientKey) : this.translate.instant('d3.lfeenPayments.allSystems');
  }

  // ===== Filters =====

  setStatus(s: MerchantStatus | ''): void {
    if (s === this.status) return;
    this.status = s;
    this.currentPage = 1;
    this.syncUrl();
  }

  toggleSystem(): void {
    this.systemOpen = !this.systemOpen;
  }

  pickSystem(id: string): void {
    this.systemOpen = false;
    if (id === this.clientKey) return;
    this.clientKey = id;
    this.currentPage = 1;
    this.syncUrl();
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (!this.systemOpen) return;
    const menu = this.host.nativeElement.querySelector('.ml-sys');
    if (menu && !menu.contains(e.target as Node)) this.systemOpen = false;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.systemOpen = false;
  }

  onSearch(value: string): void {
    this.search = value;
    this.search$.next(value.trim());
  }

  resetFilters(): void {
    this.status = '';
    this.clientKey = '';
    this.search = '';
    this.currentPage = 1;
    this.syncUrl();
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.syncUrl();
  }

  private merchantTree(m: PayMerchant) {
    return this.router.createUrlTree([this.lang, 'd3', 'lfeen-payments', 'merchants', m.id]);
  }

  /** The row's real address, for its link (BUG-4026). */
  merchantHref(m: PayMerchant): string {
    return this.rowLinks.href(this.merchantTree(m));
  }

  open(m: PayMerchant, event?: Event): void {
    this.rowLinks.open(this.merchantTree(m), event);
  }

  // ===== Display =====

  name(m: PayMerchant): string {
    return merchantName(m, this.lang) || '—';
  }

  /**
   * First letter of the distinctive word: generic words (متجر، مطعم، شركة…) and the Arabic
   * article are skipped, so «مطعم الديرة» → «د», «متجر اختبار لفين» → «ا», «Al Waha Restaurant» → «W».
   */
  initial(m: PayMerchant): string {
    const words = merchantName(m, this.lang).trim().split(/\s+/).filter(Boolean);
    const word = words.find(w => !GENERIC_NAME_WORDS.has(w.toLowerCase())) ?? words[0] ?? '';
    const bare = word.replace(/^ال(?=\S{2,})/, '').replace(/^al-(?=\S{2,})/i, '');
    return bare ? bare.charAt(0).toUpperCase() : '؟';
  }

  systemName(id: string | null | undefined): string {
    if (!id) return '—';
    return this.clients.get(id)?.name?.trim() || shortKey(id);
  }

  statusTone(s: string): string {
    return s === 'active' ? 'is-ok' : s === 'pending_review' ? 'is-warn' : s === 'restricted' ? 'is-info' : s === 'suspended' ? 'is-bad' : '';
  }

  docs(m: PayMerchant): MerchantDocsSummary {
    return this.summaries.get(m.id) ?? merchantDocsSummary(m);
  }

  /** The one-line documents label of a row. */
  docsLabel(m: PayMerchant): string {
    const d = this.docs(m);
    switch (d.kind) {
      case 'complete': return this.translate.instant('d3.lfeenPayments.merchants.docs.complete');
      case 'forced': return this.translate.instant('d3.lfeenPayments.merchants.docs.forced');
      case 'ready': return this.translate.instant('d3.lfeenPayments.merchants.docs.ready');
      case 'rejected': return translatePlural(this.translate, 'd3.lfeenPayments.merchants.docs.rejected', d.rejected);
      case 'toUpload': return translatePlural(this.translate, 'd3.lfeenPayments.merchants.docs.toUpload', d.toUpload);
      case 'notAccepted': return translatePlural(this.translate, 'd3.lfeenPayments.merchants.missingDocs', d.missing.length);
      default: return '—';
    }
  }

  /** Under "activated despite missing documents": which ones. */
  forcedLine(m: PayMerchant): string {
    const names = this.docs(m).missing.map(t => {
      const key = documentTypeKey(t);
      return key ? this.translate.instant(key) : t;
    });
    return this.translate.instant('d3.lfeenPayments.merchants.docs.forcedMissing', { docs: names.join(this.lang === 'en' ? ', ' : '، ') });
  }

  num(n: number): string {
    return formatAppNumber(n, this.lang);
  }

  date(v: string | null | undefined): string {
    return lpDate(v, this.lang);
  }
}
