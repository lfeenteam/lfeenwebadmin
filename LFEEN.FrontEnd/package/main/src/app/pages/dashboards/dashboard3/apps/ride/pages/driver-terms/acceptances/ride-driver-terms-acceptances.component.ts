import { Component, DestroyRef, NgZone, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription, combineLatest, forkJoin } from 'rxjs';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import {
  RIDE_DRIVER_TERMS_RULES, RideDriverTermsAcceptance, RideDriverTermsAcceptancesPage, RideDriverTermsDetail, RideDriverTermsSummary,
} from '../../../interfaces/ride-driver-terms.model';
import { RideDriverTermsApi } from '../../../services/ride-driver-terms.service';
import { RideDriverTermsPageStatus, driverTermsPageStatus, parseRideDriverTermsError } from '../../../utils/ride-driver-terms-errors';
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
 */
@Component({
  selector: 'app-ride-driver-terms-acceptances',
  standalone: true,
  imports: [TranslateModule, AppPluralPipe, TablerIconsModule],
  templateUrl: './ride-driver-terms-acceptances.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../ride-driver-terms.component.scss'],
})
export class RideDriverTermsAcceptancesComponent implements OnInit {
  private api = inject(RideDriverTermsApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  readonly status = signal<RideDriverTermsPageStatus>('loading');
  readonly detail = signal<RideDriverTermsDetail | null>(null);
  readonly versions = signal<RideDriverTermsSummary[]>([]);
  readonly data = signal<RideDriverTermsAcceptancesPage | null>(null);
  readonly page = signal(1);

  readonly currentVersion = computed(() => currentTermsVersion(this.versions()));
  readonly items = computed(() => this.data()?.items ?? []);
  readonly acceptedPercent = computed(() => {
    const d = this.data();
    return d ? termsPercent(d.approvedDriversCount - d.notAcceptedCount, d.approvedDriversCount) : 0;
  });

  /** The app version column shows only when some captain on this page has one. */
  readonly hasAppVersion = computed(() => this.items().some((a) => !!a.appVersion));
  /** Another page is on its way: grey rows stand in for the table. */
  readonly pageLoading = computed(() => this.status() === 'loading' && !!this.data());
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
    const has = !!this.data();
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
      page: this.api.acceptances(version, this.page(), RIDE_DRIVER_TERMS_RULES.pageSize),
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
        error: (err) => this.status.set(driverTermsPageStatus(parseRideDriverTermsError(err))),
      });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  toVersion(): void {
    const d = this.detail();
    this.router.navigateByUrl(d ? `${termsBaseUrl(this.router.url)}/${d.version}` : termsBaseUrl(this.router.url));
  }

  toList(): void {
    this.router.navigateByUrl(termsBaseUrl(this.router.url));
  }

  /** The captain's own page (/d3/ride/captains/:driverId). */
  openCaptain(a: RideDriverTermsAcceptance): void {
    const base = termsBaseUrl(this.router.url).replace(/\/captain-terms$/, '');
    this.router.navigateByUrl(`${base}/captains/${encodeURIComponent(a.driverId)}`);
  }

  onRowKey(event: KeyboardEvent, a: RideDriverTermsAcceptance): void {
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
