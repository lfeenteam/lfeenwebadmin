import { Component, DestroyRef, NgZone, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription, combineLatest, forkJoin } from 'rxjs';
import {
  RIDE_RIDER_TERMS_RULES, RideRiderTermsAcceptancesPage, RideRiderTermsDetail, RideRiderTermsSummary,
} from '../../../interfaces/ride-rider-terms.model';
import { RideRiderTermsApi } from '../../../services/ride-rider-terms.service';
import { RideRiderTermsPageStatus, parseRideRiderTermsError, riderTermsPageStatus } from '../../../utils/ride-rider-terms-errors';
import {
  currentTermsVersion, readRiderTermsPage, readTermsVersion, riderTermsBaseUrl, termsDate, termsState, termsTime, termsTitle,
} from '../ride-rider-terms-format';

/**
 * TAS-3815: who accepted one rider terms version (/d3/ride/rider-terms/:version/acceptances?page=),
 * RideTrips.View. On top: how many accepted this very version, since when it is published, and its
 * state. Then the riders who accepted, newest first, 20 a page: when, from which app (platform +
 * version) and IP. There is no "approved riders" count (any account can be a rider), so no share.
 */
@Component({
  selector: 'app-ride-rider-terms-acceptances',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-rider-terms-acceptances.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../../driver-terms/ride-driver-terms.component.scss', '../ride-rider-terms.component.scss'],
})
export class RideRiderTermsAcceptancesComponent implements OnInit {
  private api = inject(RideRiderTermsApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  readonly status = signal<RideRiderTermsPageStatus>('loading');
  readonly detail = signal<RideRiderTermsDetail | null>(null);
  readonly versions = signal<RideRiderTermsSummary[]>([]);
  readonly data = signal<RideRiderTermsAcceptancesPage | null>(null);
  readonly page = signal(1);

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
    const to = this.data()?.totalCount ?? 0;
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
        this.load(readTermsVersion(p.get('version')));
      });
  }

  load(version: number | null = this.detail()?.version ?? readTermsVersion(this.route.snapshot.paramMap.get('version'))): void {
    if (version === null) {
      this.status.set('notFound');
      return;
    }
    this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = forkJoin({
      detail: this.api.get(version),
      list: this.api.list(),
      page: this.api.acceptances(version, this.page(), RIDE_RIDER_TERMS_RULES.pageSize),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ detail, list, page }) => {
          if (!detail) {
            this.status.set('notFound');
            return;
          }
          this.detail.set(detail);
          this.versions.set(list);
          this.data.set(page);
          this.status.set('ready');
          // A page past the end (e.g. a hand-edited link): the last one.
          if (!page.items.length && this.page() > 1 && page.totalPages < this.page()) this.goPage(page.totalPages);
        },
        error: (err) => this.status.set(riderTermsPageStatus(parseRideRiderTermsError(err))),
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
