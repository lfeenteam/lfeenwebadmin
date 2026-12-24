import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import {
  RIDE_RATING_DISPUTE_DEFAULT_FILTER, RIDE_RATING_DISPUTE_FILTERS, RIDE_RATING_DISPUTE_RULES, RideRatingDispute, RideRatingDisputeFilter,
  RideRatingDisputePage,
} from '../../../interfaces/ride-rating-disputes.model';
import { RIDE_RATING_DISPUTES_LOCAL_DATA, RideRatingDisputesApi } from '../../../services/ride-rating-disputes.service';
import { parseRideRatingDisputeError } from '../../../utils/ride-rating-disputes-errors';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { rideTripTime } from '../../trips/ride-trips-format';
import { rideSafetyInitials } from '../../safety/ride-safety-format';
import { rideSupportAge } from '../ride-support-format';
import { RideRatingDisputeTextGroup, rideRatingDisputeText, rideRatingExclusionText, rideRatingTone } from './ride-rating-disputes-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** The list re-reads itself this often while visible (there is no live event for new disputes). */
const REFRESH_MS = 60_000;

/** ?status= and ?page= of the tab; unknown values open the defaults. */
export function readDisputesState(p: Params): { status: RideRatingDisputeFilter; page: number } {
  const status = RIDE_RATING_DISPUTE_FILTERS.includes(p['status']) ? (p['status'] as RideRatingDisputeFilter) : RIDE_RATING_DISPUTE_DEFAULT_FILTER;
  const page = Number(p['page']);
  return { status, page: Number.isInteger(page) && page > 1 ? page : 1 };
}

/**
 * TAS-3679: the "Rating disputes" tab of the lost items & complaints page (/d3/ride/support?tab=disputes).
 * Open disputes first (the one waiting longest on top), as the relay orders them, each with the
 * rider's real stars (the captain never sees them) and whether the rating already doesn't count.
 * A row opens the dispute, where an admin with RideSupport.Manage accepts or refuses it. Reloads
 * every minute while visible, and reports the open count to the page's tab.
 */
@Component({
  selector: 'app-ride-rating-disputes',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-rating-disputes.component.html',
  // The SOS list's look (strip, tabs, table) is reused as it is; this tab only adds its own bits.
  styleUrls: ['../../safety/ride-safety.component.scss', './ride-rating-disputes.component.scss'],
})
export class RideRatingDisputesComponent implements OnInit {
  private api = inject(RideRatingDisputesApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  /** The open count after each load, for the page's tab. */
  readonly openCount = output<number>();

  readonly localData = RIDE_RATING_DISPUTES_LOCAL_DATA;
  readonly filters = RIDE_RATING_DISPUTE_FILTERS;

  readonly status = signal<PageStatus>('loading');
  readonly filter = signal<RideRatingDisputeFilter>(RIDE_RATING_DISPUTE_DEFAULT_FILTER);
  readonly pageNumber = signal(1);
  readonly data = signal<RideRatingDisputePage | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  readonly counts = computed(() => this.data()?.counts ?? { open: 0, oldestOpenAtUtc: null });
  readonly items = computed(() => this.data()?.items ?? []);
  readonly oldestAge = computed(() => rideSupportAge(this.translate, this.counts().oldestOpenAtUtc, this.now()));
  /** The oldest open dispute on this page (the strip's button), when the page shows it. */
  readonly oldestOpen = computed(() => this.items().find((d) => d.statusKey === 'open') ?? null);

  private loadSub: Subscription | null = null;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    const refresh = setInterval(() => this.autoRefresh(), REFRESH_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(tick);
      clearInterval(refresh);
    });
  }

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const s = readDisputesState(p);
      this.filter.set(s.status);
      this.pageNumber.set(s.page);
      this.load();
    });
  }

  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .list({ status: this.filter(), pageNumber: this.pageNumber(), pageSize: RIDE_RATING_DISPUTE_RULES.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.data.set(page);
          this.status.set('ready');
          this.now.set(Date.now());
          this.today.set(riyadhToday());
          this.openCount.emit(page.counts.open);
          // The page emptied (e.g. its last dispute was decided): step back.
          if (!page.items.length && this.pageNumber() > 1) this.goPage(this.pageNumber() - 1);
        },
        error: (err) => {
          this.refreshing.set(false);
          // A failed background refresh keeps the list on screen.
          if (silent && this.status() === 'ready') return;
          const e = parseRideRatingDisputeError(err);
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  setFilter(f: RideRatingDisputeFilter): void {
    if (f === this.filter()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { status: f === RIDE_RATING_DISPUTE_DEFAULT_FILTER ? null : f, page: null }, queryParamsHandling: 'merge' });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  open(d: RideRatingDispute): void {
    this.router.navigate(['disputes', d.disputeId], { relativeTo: this.route });
  }

  onRowKey(event: KeyboardEvent, d: RideRatingDispute): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(d);
    }
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  ref(id: string): string {
    return shortRef(id);
  }

  text(group: RideRatingDisputeTextGroup, key: string | null): string {
    return rideRatingDisputeText(this.translate, group, key);
  }

  reason(d: RideRatingDispute): string {
    return d.reasonText || this.text('reason', d.reasonKey);
  }

  exclusion(key: string | null): string {
    return rideRatingExclusionText(this.translate, key);
  }

  tone(stars: number | null): string {
    return rideRatingTone(stars);
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  age(utc: string | null): string {
    return rideSupportAge(this.translate, utc, this.now());
  }

  initials(name: string): string {
    return rideSafetyInitials(name);
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }
}
