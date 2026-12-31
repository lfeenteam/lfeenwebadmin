import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, NgZone, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Observable, Subscription, catchError, combineLatest, forkJoin, map, of } from 'rxjs';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import {
  RIDE_DRIVER_TERMS_RULES, RideDriverTermsAcceptancesPage, RideDriverTermsDetail, RideDriverTermsPendingPage, RideDriverTermsSummary,
} from '../../../interfaces/ride-driver-terms.model';
import { RideDriverTermsApi } from '../../../services/ride-driver-terms.service';
import {
  RideDriverTermsPageStatus, driverTermsPageStatus, parseRideDriverTermsError, rideDriverTermsErrorText,
} from '../../../utils/ride-driver-terms-errors';
import { readBlobError } from '../../../utils/ride-drivers-errors';
import {
  RIDE_TERMS_PLATFORM_FILTERS, RIDE_TERMS_SEARCH_MAX, RideTermsAcceptancesFilter, RideTermsFile, RideTermsPlatformFilter,
  hasTermsFilter, readTermsPlatform, readTermsSearch, saveTermsFile,
} from '../../../utils/ride-terms-filters';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { currentTermsVersion, readTermsVersion, termsBaseUrl, termsDate, termsPercent, termsState, termsTime, termsTitle } from '../ride-driver-terms-format';

/** ?page= as a whole number ≥ 1 (anything else is page 1). */
export function readTermsPage(v: unknown): number {
  const n = Number(v);
  return typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(n) && n > 1 ? n : 1;
}

/**
 * TAS-3736: who accepted one version (/d3/ride/captain-terms/:version/acceptances?page=),
 * RideDrivers.View. On top: approved captains who have not accepted this very version yet (they
 * can't go online until they do, when it is the version in force), who did, and how many approved
 * captains there are now. Then the captains who accepted, newest first, 20 a page: when, from which
 * app (platform + version) and IP. A captain opens their page.
 *
 * TAS-4145: a search (?q=: name, plate or mobile), a platform filter (?platform=) and a CSV export
 * of what matches; and a second tab (?tab=pending) listing the approved captains who haven't
 * accepted yet (name + mobile; search only), with its own export. The numbers on top stay the
 * version's own (no filter); each list's count follows the filter.
 */

export type RideDriverTermsTab = 'accepted' | 'pending';

function totalsOf(version: number, p: RideDriverTermsAcceptancesPage): TermsTotals {
  return { version, totalCount: p.totalCount, approvedDriversCount: p.approvedDriversCount, notAcceptedCount: p.notAcceptedCount };
}

/** The version's own numbers (no filter), for the summary on top. */
interface TermsTotals {
  version: number;
  totalCount: number;
  approvedDriversCount: number;
  notAcceptedCount: number;
}

type TermsRows = { tab: 'accepted'; page: RideDriverTermsAcceptancesPage } | { tab: 'pending'; page: RideDriverTermsPendingPage };

@Component({
  selector: 'app-ride-driver-terms-acceptances',
  standalone: true,
  imports: [TranslateModule, AppPluralPipe, TablerIconsModule, FormsModule],
  templateUrl: './ride-driver-terms-acceptances.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../ride-driver-terms.component.scss'],
})
export class RideDriverTermsAcceptancesComponent implements OnInit {
  private api = inject(RideDriverTermsApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private document = inject(DOCUMENT);

  readonly status = signal<RideDriverTermsPageStatus>('loading');
  readonly detail = signal<RideDriverTermsDetail | null>(null);
  readonly versions = signal<RideDriverTermsSummary[]>([]);
  readonly data = signal<RideDriverTermsAcceptancesPage | null>(null);
  readonly page = signal(1);

  // ── TAS-4145: tabs, search, platform, export ────────────────────────────────
  readonly tab = signal<RideDriverTermsTab>('accepted');
  readonly pending = signal<RideDriverTermsPendingPage | null>(null);
  readonly platforms = RIDE_TERMS_PLATFORM_FILTERS;
  readonly searchMax = RIDE_TERMS_SEARCH_MAX;
  readonly search = signal('');
  readonly platformFilter = signal<RideTermsPlatformFilter | null>(null);
  /** The platform applies to the acceptances only (the relay has none for "not accepted"). */
  readonly filtered = computed(() => !!this.search() || (this.tab() === 'accepted' && !!this.platformFilter()));
  /** The search box's text; sent on Enter, not on every key. */
  searchText = '';
  private readonly totals = signal<TermsTotals | null>(null);
  readonly filterError = signal<string | null>(null);
  readonly exporting = signal(false);
  readonly exportError = signal<string | null>(null);

  /** The numbers on top: the version's own, whatever the list is filtered by. */
  readonly topStats = computed<TermsTotals | null>(() => {
    const d = this.detail();
    const t = this.totals();
    if (d && t && t.version === d.version) return t;
    const p = this.data();
    return d && p ? { version: d.version, totalCount: p.totalCount, approvedDriversCount: p.approvedDriversCount, notAcceptedCount: p.notAcceptedCount } : null;
  });
  /** The open tab's list has arrived. */
  readonly listReady = computed(() => (this.tab() === 'pending' ? !!this.pending() : !!this.data()));
  readonly listTotal = computed(() => (this.tab() === 'pending' ? this.pending()?.totalCount : this.data()?.totalCount) ?? 0);
  readonly listPages = computed(() => (this.tab() === 'pending' ? this.pending()?.totalPages : this.data()?.totalPages) ?? 1);

  readonly currentVersion = computed(() => currentTermsVersion(this.versions()));
  readonly items = computed(() => this.data()?.items ?? []);
  readonly pendingItems = computed(() => this.pending()?.items ?? []);
  readonly acceptedPercent = computed(() => {
    const s = this.topStats();
    return s ? termsPercent(s.approvedDriversCount - s.notAcceptedCount, s.approvedDriversCount) : 0;
  });

  /** The app version column shows only when some captain on this page has one. */
  readonly hasAppVersion = computed(() => this.items().some((a) => !!a.appVersion));
  /** Another page is on its way: grey rows stand in for the table. */
  readonly pageLoading = computed(() => this.status() === 'loading' && !!this.detail());
  readonly skeletonRows = Array.from({ length: 5 }, (_, i) => i);

  /**
   * The numbers on top (ring, not accepted yet, accepted) count up together when a version's
   * numbers arrive: one 0 → 1 factor, so they always agree. Straight there with reduced motion.
   */
  readonly countFactor = signal(1);
  private countFrame: number | null = null;
  private countedFor: number | null = null;
  private readonly zone = inject(NgZone);
  private readonly countUp = effect(() => {
    const d = this.detail();
    const has = !!this.topStats();
    untracked(() => {
      if (!d || !has || this.countedFor === d.version) return;
      this.countedFor = d.version;
      this.animateCount();
    });
  });

  private loadSub: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.countFrame !== null) cancelAnimationFrame(this.countFrame);
    });
  }

  /** A number shown on top, at the current point of the count-up. */
  shown(n: number): number {
    return Math.round(n * this.countFactor());
  }

  private animateCount(): void {
    if (this.countFrame !== null) cancelAnimationFrame(this.countFrame);
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || typeof requestAnimationFrame !== 'function') {
      this.countFactor.set(1);
      return;
    }
    this.countFactor.set(0);
    const t0 = Date.now();
    const step = () => {
      const p = Math.min(1, (Date.now() - t0) / 800);
      this.zone.run(() => this.countFactor.set(1 - Math.pow(1 - p, 3)));
      this.countFrame = p < 1 ? requestAnimationFrame(step) : null;
    };
    this.zone.runOutsideAngular(() => (this.countFrame = requestAnimationFrame(step)));
  }

  ngOnInit(): void {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([p, q]) => {
        this.page.set(readTermsPage(q.get('page')));
        this.tab.set(q.get('tab') === 'pending' ? 'pending' : 'accepted');
        const search = readTermsSearch(q.get('q'));
        this.search.set(search);
        this.searchText = search;
        this.platformFilter.set(readTermsPlatform(q.get('platform')));
        this.load(readTermsVersion(p.get('version')));
      });
  }

  private filter(): RideTermsAcceptancesFilter {
    return { search: this.search(), platform: this.platformFilter() };
  }

  load(version: number | null = this.detail()?.version ?? readTermsVersion(this.route.snapshot.paramMap.get('version'))): void {
    if (version === null) {
      this.status.set('notFound');
      return;
    }
    this.status.set('loading');
    this.loadSub?.unsubscribe();
    const size = RIDE_DRIVER_TERMS_RULES.pageSize;
    const tab = this.tab();
    const filter = this.filter();
    const active = tab === 'accepted' && hasTermsFilter(filter);
    let rows$: Observable<TermsRows>;
    if (tab === 'pending') {
      rows$ = this.api.notAccepted(version, this.page(), size, this.search() || null).pipe(map((page) => ({ tab: 'pending' as const, page })));
    } else {
      // Without a filter the request is exactly what it was before TAS-4145.
      const page$ = active ? this.api.acceptances(version, this.page(), size, filter) : this.api.acceptances(version, this.page(), size);
      rows$ = page$.pipe(map((page) => ({ tab: 'accepted' as const, page })));
    }
    // The numbers on top come from an unfiltered acceptances answer: ask one small page when the
    // list shown isn't one (filtered, or the "not accepted" tab) and we don't have them yet.
    const needTotals = (tab === 'pending' || active) && this.totals()?.version !== version;
    this.loadSub = forkJoin({
      detail: this.api.get(version),
      list: this.api.list(),
      rows: rows$,
      base: needTotals ? this.api.acceptances(version, 1, 1).pipe(catchError(() => of(null))) : of(null),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ detail, list, rows, base }) => {
          if (!detail) {
            this.status.set('notFound');
            return;
          }
          if (rows.tab === 'accepted') {
            this.data.set(rows.page);
            if (!active) this.totals.set(totalsOf(version, rows.page));
          } else {
            this.pending.set(rows.page);
          }
          if (base) this.totals.set(totalsOf(version, base));
          this.detail.set(detail);
          this.versions.set(list);
          this.status.set('ready');
          // A draft has nobody to wait for: the "not accepted" tab is for published versions.
          if (rows.tab === 'pending' && !detail.isPublished) {
            this.setTab('accepted');
            return;
          }
          // A page past the end (e.g. a hand-edited link): the last one.
          const p = rows.page;
          if (!p.items.length && this.page() > 1 && p.totalPages < this.page()) this.goPage(p.totalPages);
        },
        error: (err) => {
          const e = parseRideDriverTermsError(err);
          if (e.target === 'filter') {
            // A refused search never hides the page: say so by the search box, drop the filter.
            this.filterError.set(rideDriverTermsErrorText(this.translate, e));
            if (this.detail()?.version === version) this.status.set('ready');
            this.setFilter('', null, true);
            return;
          }
          this.status.set(driverTermsPageStatus(e));
        },
      });
  }

  goPage(n: number): void {
    const pages = this.listPages();
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  /** The tab lives in the link; the search carries over, the platform (acceptances only) doesn't. */
  setTab(t: RideDriverTermsTab): void {
    this.exportError.set(null);
    this.filterError.set(null);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: t === 'pending' ? 'pending' : null, platform: null, page: null },
      queryParamsHandling: 'merge',
    });
  }

  /** Enter in the search box. */
  submitSearch(): void {
    const q = readTermsSearch(this.searchText);
    if (q === this.search()) return;
    this.setFilter(q, this.platformFilter());
  }

  clearSearch(): void {
    this.searchText = '';
    if (this.search()) this.setFilter('', this.platformFilter());
  }

  setPlatform(p: RideTermsPlatformFilter | null): void {
    if (p === this.platformFilter()) return;
    this.setFilter(this.search(), p);
  }

  clearFilters(): void {
    this.searchText = '';
    this.setFilter('', null);
  }

  /** The filter lives in the link (shareable, back button); a new filter starts on page 1. */
  private setFilter(q: string, platform: RideTermsPlatformFilter | null, keepError = false): void {
    if (!keepError) this.filterError.set(null);
    this.exportError.set(null);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { q: q || null, platform: platform || null, page: null },
      queryParamsHandling: 'merge',
    });
  }

  /** What the open tab shows now (with its filter), as the relay's CSV. */
  exportCsv(): void {
    const d = this.detail();
    if (!d || this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set(null);
    const filter = this.filter();
    const file$: Observable<RideTermsFile> = this.tab() === 'pending'
      ? this.api.exportNotAccepted(d.version, this.search() || null)
      : this.api.exportAcceptances(d.version, hasTermsFilter(filter) ? filter : undefined);
    file$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (file) => {
        this.exporting.set(false);
        saveTermsFile(this.document, file);
      },
      error: async (err) => {
        const e = parseRideDriverTermsError(await readBlobError(err));
        this.exporting.set(false);
        this.exportError.set(rideDriverTermsErrorText(this.translate, e));
      },
    });
  }

  toVersion(): void {
    const d = this.detail();
    this.router.navigateByUrl(d ? `${termsBaseUrl(this.router.url)}/${d.version}` : termsBaseUrl(this.router.url));
  }

  toList(): void {
    this.router.navigateByUrl(termsBaseUrl(this.router.url));
  }

  /** The captain's own page (/d3/ride/captains/:driverId). */
  openCaptain(a: { driverId: string }): void {
    const base = termsBaseUrl(this.router.url).replace(/\/captain-terms$/, '');
    this.router.navigateByUrl(`${base}/captains/${encodeURIComponent(a.driverId)}`);
  }

  onRowKey(event: KeyboardEvent, a: { driverId: string }): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.openCaptain(a);
    }
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  state(): 'current' | 'previous' | 'draft' {
    const d = this.detail();
    return d ? termsState(d, this.currentVersion()) : 'draft';
  }

  /** One letter in a grey circle (as on the rider terms page); "?" without a name. */
  initial(name: string | null): string {
    return (name ?? '').trim().charAt(0) || '?';
  }

  ref(id: string): string {
    return shortRef(id);
  }

  /** The platform's name; null when it wasn't recorded (the page says so in words). */
  platform(p: string | null): string | null {
    if (p === 'ios') return 'iOS';
    if (p === 'android') return 'Android';
    return p?.trim() || null;
  }

  platformIcon(p: string | null): string {
    return p === 'ios' ? 'brand-apple' : p === 'android' ? 'brand-android' : 'device-mobile';
  }

  /** A filter button's words: iOS / Android as brands, "unknown" in the page's language. */
  platformFilterLabel(p: RideTermsPlatformFilter): string {
    return p === 'unknown' ? this.translate.instant('d3.ride.driverTerms.acc.platformUnknown') : (this.platform(p) ?? p);
  }

  /** "yesterday", "3 days ago"… in the page's language, under the date. */
  ago(utc: string | null): string {
    const t = utc ? Date.parse(utc) : NaN;
    if (!Number.isFinite(t)) return '';
    const minutes = Math.round((t - Date.now()) / 60_000);
    const rtf = new Intl.RelativeTimeFormat(this.translate.currentLang === 'en' ? 'en' : 'ar-u-nu-latn', { numeric: 'auto' });
    if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return rtf.format(hours, 'hour');
    return rtf.format(Math.round(hours / 24), 'day');
  }

  date(utc: string | null): string {
    return termsDate(this.translate, utc);
  }

  time(utc: string | null): string {
    return termsTime(this.translate, utc);
  }

  title(t: { titleAr: string; titleEn: string }): string {
    return termsTitle(this.translate, t);
  }
}
