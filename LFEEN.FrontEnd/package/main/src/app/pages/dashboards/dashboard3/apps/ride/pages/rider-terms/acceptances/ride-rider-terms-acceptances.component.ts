import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, NgZone, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription, catchError, combineLatest, forkJoin, of } from 'rxjs';
import {
  RIDE_RIDER_TERMS_RULES, RideRiderTermsAcceptancesPage, RideRiderTermsDetail, RideRiderTermsSummary,
} from '../../../interfaces/ride-rider-terms.model';
import { RideRiderTermsApi } from '../../../services/ride-rider-terms.service';
import { readBlobError } from '../../../utils/ride-drivers-errors';
import {
  RideRiderTermsPageStatus, parseRideRiderTermsError, rideRiderTermsErrorText, riderTermsPageStatus,
} from '../../../utils/ride-rider-terms-errors';
import {
  RIDE_TERMS_PLATFORM_FILTERS, RIDE_TERMS_SEARCH_MAX, RideTermsAcceptancesFilter, RideTermsPlatformFilter,
  hasTermsFilter, readTermsPlatform, readTermsSearch, saveTermsFile,
} from '../../../utils/ride-terms-filters';
import {
  currentTermsVersion, readRiderTermsPage, readTermsVersion, riderTermsBaseUrl, termsDate, termsState, termsTime, termsTitle,
} from '../ride-rider-terms-format';

/**
 * TAS-3815: who accepted one rider terms version (/d3/ride/rider-terms/:version/acceptances?page=),
 * RideTrips.View. On top: how many accepted this very version, since when it is published, and its
 * state. Then the riders who accepted, newest first, 20 a page: when, from which app (platform +
 * version) and IP. There is no "approved riders" count (any account can be a rider), so no share.
 *
 * TAS-4145: a search by the rider's name (?q=), a platform filter (?platform=ios|android|unknown)
 * and a CSV export of everything that matches. The count on top stays the version's own total;
 * the list's count follows the filter.
 */
@Component({
  selector: 'app-ride-rider-terms-acceptances',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, FormsModule],
  templateUrl: './ride-rider-terms-acceptances.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../../driver-terms/ride-driver-terms.component.scss', '../ride-rider-terms.component.scss'],
})
export class RideRiderTermsAcceptancesComponent implements OnInit {
  private api = inject(RideRiderTermsApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private document = inject(DOCUMENT);

  readonly status = signal<RideRiderTermsPageStatus>('loading');
  readonly detail = signal<RideRiderTermsDetail | null>(null);
  readonly versions = signal<RideRiderTermsSummary[]>([]);
  readonly data = signal<RideRiderTermsAcceptancesPage | null>(null);
  readonly page = signal(1);

  // ── TAS-4145: search, platform, export ──────────────────────────────────────
  readonly platforms = RIDE_TERMS_PLATFORM_FILTERS;
  readonly searchMax = RIDE_TERMS_SEARCH_MAX;
  /** What the list is filtered by now (from the link). */
  readonly search = signal('');
  readonly platformFilter = signal<RideTermsPlatformFilter | null>(null);
  readonly filtered = computed(() => hasTermsFilter({ search: this.search(), platform: this.platformFilter() }));
  /** The search box's text; sent on Enter, not on every key. */
  searchText = '';
  /** The version's own total (no filter), kept for the count on top while the list is filtered. */
  private readonly baseTotal = signal<{ version: number; total: number } | null>(null);
  readonly topTotal = computed(() => {
    const d = this.detail();
    const b = this.baseTotal();
    return d && b && b.version === d.version ? b.total : (this.data()?.totalCount ?? 0);
  });
  readonly filterError = signal<string | null>(null);
  readonly exporting = signal(false);
  readonly exportError = signal<string | null>(null);

  readonly currentVersion = computed(() => currentTermsVersion(this.versions()));
  readonly items = computed(() => this.data()?.items ?? []);
  /** The app version column shows only when some rider on this page has one. */
  readonly hasAppVersion = computed(() => this.items().some((a) => !!a.appVersion));
  /** Another page is on its way: grey rows stand in for the table. */
  readonly pageLoading = computed(() => this.status() === 'loading' && !!this.data());
  readonly skeletonRows = Array.from({ length: 5 }, (_, i) => i);

  /** The count on top, counted up to its value when it arrives (straight there with reduced motion). */
  readonly shownTotal = signal(0);
  private countFrame: number | null = null;
  private readonly zone = inject(NgZone);
  private readonly countUp = effect(() => {
    const to = this.topTotal();
    untracked(() => this.animateTotal(to));
  });

  private loadSub: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.countFrame !== null) cancelAnimationFrame(this.countFrame);
    });
  }

  private animateTotal(to: number): void {
    if (this.countFrame !== null) cancelAnimationFrame(this.countFrame);
    this.countFrame = null;
    const from = this.shownTotal();
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (from === to || reduce || typeof requestAnimationFrame !== 'function') {
      this.shownTotal.set(to);
      return;
    }
    const t0 = Date.now();
    const step = () => {
      const p = Math.min(1, (Date.now() - t0) / 700);
      this.zone.run(() => this.shownTotal.set(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)))));
      this.countFrame = p < 1 ? requestAnimationFrame(step) : null;
    };
    this.zone.runOutsideAngular(() => (this.countFrame = requestAnimationFrame(step)));
  }

  ngOnInit(): void {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([p, q]) => {
        this.page.set(readRiderTermsPage(q.get('page')));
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
    const size = RIDE_RIDER_TERMS_RULES.pageSize;
    const filter = this.filter();
    const active = hasTermsFilter(filter);
    // Without a filter the request is exactly what it was before TAS-4145.
    const page$ = active ? this.api.acceptances(version, this.page(), size, filter) : this.api.acceptances(version, this.page(), size);
    // Filtered on arrival (a shared link): one small unfiltered ask for the count on top.
    const needBase = active && this.baseTotal()?.version !== version;
    this.loadSub = forkJoin({
      detail: this.api.get(version),
      list: this.api.list(),
      page: page$,
      base: needBase ? this.api.acceptances(version, 1, 1).pipe(catchError(() => of(null))) : of(null),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ detail, list, page, base }) => {
          if (!detail) {
            this.status.set('notFound');
            return;
          }
          if (!active) this.baseTotal.set({ version, total: page.totalCount });
          else if (base) this.baseTotal.set({ version, total: base.totalCount });
          this.detail.set(detail);
          this.versions.set(list);
          this.data.set(page);
          this.status.set('ready');
          // A page past the end (e.g. a hand-edited link): the last one.
          if (!page.items.length && this.page() > 1 && page.totalPages < this.page()) this.goPage(page.totalPages);
        },
        error: (err) => {
          const e = parseRideRiderTermsError(err);
          if (e.target === 'filter') {
            // A refused search never hides the page: say so by the search box, drop the filter.
            this.filterError.set(rideRiderTermsErrorText(this.translate, e));
            if (this.detail()?.version === version) this.status.set('ready');
            this.setFilter('', null, true);
            return;
          }
          this.status.set(riderTermsPageStatus(e));
        },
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

  /** Every acceptance that matches the filter now, as the relay's CSV. */
  exportCsv(): void {
    const d = this.detail();
    if (!d || this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set(null);
    const filter = this.filter();
    this.api
      .exportAcceptances(d.version, hasTermsFilter(filter) ? filter : undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (file) => {
          this.exporting.set(false);
          saveTermsFile(this.document, file);
        },
        error: async (err) => {
          const e = parseRideRiderTermsError(await readBlobError(err));
          this.exporting.set(false);
          this.exportError.set(rideRiderTermsErrorText(this.translate, e));
        },
      });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  toVersion(): void {
    const d = this.detail();
    this.router.navigateByUrl(d ? `${riderTermsBaseUrl(this.router.url)}/${d.version}` : riderTermsBaseUrl(this.router.url));
  }

  toList(): void {
    this.router.navigateByUrl(riderTermsBaseUrl(this.router.url));
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  state(): 'current' | 'previous' | 'draft' {
    const d = this.detail();
    return d ? termsState(d, this.currentVersion()) : 'draft';
  }

  /** One letter in a grey circle (as on the other Ride pages); "?" without a name. */
  initial(name: string | null): string {
    return (name ?? '').trim().charAt(0) || '?';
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
    return p === 'unknown' ? this.translate.instant('d3.ride.riderTerms.acc.platformUnknown') : (this.platform(p) ?? p);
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
