import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import {
  RIDE_TRIP_REFUND_DEFAULT_FILTER, RIDE_TRIP_REFUND_FILTERS, RIDE_TRIP_REFUND_RULES, RideTripRefund, RideTripRefundFilter, RideTripRefundPage,
} from '../../../interfaces/ride-trip-refunds.model';
import { RIDE_TRIP_REFUNDS_LOCAL_DATA, RideTripRefundsApi } from '../../../services/ride-trip-refunds.service';
import { parseRideTripRefundError } from '../../../utils/ride-trip-refunds-errors';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { rideSafetyInitials } from '../../safety/ride-safety-format';
import { rideTripTime } from '../../trips/ride-trips-format';
import { rideSupportAge } from '../ride-support-format';
import {
  RideTripRefundTextGroup, rideRefundAmount, rideTripRefundOwner, rideTripRefundShownStatus, rideTripRefundText,
} from './ride-trip-refunds-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** The list re-reads itself this often while visible (the bell carries the live events). */
const REFRESH_MS = 60_000;
const SEARCH_DEBOUNCE_MS = 400;

/** ?status=, ?number= and ?page= of the tab; unknown values open the defaults. */
export function readRefundsState(p: Params): { status: RideTripRefundFilter; number: string; page: number } {
  const status = RIDE_TRIP_REFUND_FILTERS.includes(p['status']) ? (p['status'] as RideTripRefundFilter) : RIDE_TRIP_REFUND_DEFAULT_FILTER;
  const raw = typeof p['number'] === 'string' ? p['number'].trim() : '';
  const page = Number(p['page']);
  return {
    status,
    number: raw.length >= RIDE_TRIP_REFUND_RULES.numberMin ? raw : '',
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

/** Every refund waiting on support (the page tab's badge): new, in review, second approval, not sent. */
export function rideRefundsWaiting(c: RideTripRefundPage['counts']): number {
  return c.requested + c.inReview + c.awaitingApproval + c.failed;
}

/**
 * TAS-4090: the "Refund requests" tab of the support page (/d3/ride/support?tab=refunds). The four
 * waiting counts (the relay's `counts`, whatever the filter), the oldest waiting request, the status
 * filters and a search by the number the rider reads (RF-…), then the requests oldest first, as the
 * relay orders them. A row opens the request, where an admin with RideRefunds.Approve decides.
 * Reloads every minute while visible, and reports the waiting count to the page's tab.
 */
@Component({
  selector: 'app-ride-trip-refunds',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiyalComponent],
  templateUrl: './ride-trip-refunds.component.html',
  // The SOS list's look (strip, cards, tabs, table) is reused as it is; this tab only adds its own bits.
  styleUrls: ['../../safety/ride-safety.component.scss', './ride-trip-refunds.component.scss'],
})
export class RideTripRefundsComponent implements OnInit {
  private api = inject(RideTripRefundsApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  /** The waiting count after each load, for the page's tab. */
  readonly waitingCount = output<number>();

  readonly localData = RIDE_TRIP_REFUNDS_LOCAL_DATA;
  readonly filters = RIDE_TRIP_REFUND_FILTERS;
  readonly numberMin = RIDE_TRIP_REFUND_RULES.numberMin;

  readonly status = signal<PageStatus>('loading');
  readonly filter = signal<RideTripRefundFilter>(RIDE_TRIP_REFUND_DEFAULT_FILTER);
  readonly number = signal('');
  /** What is typed in the search box (sent once it has 4 characters, or is cleared). */
  readonly search = signal('');
  readonly pageNumber = signal(1);
  readonly data = signal<RideTripRefundPage | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  readonly counts = computed(() => this.data()?.counts ?? { requested: 0, inReview: 0, awaitingApproval: 0, failed: 0, oldestRequestedAtUtc: null });
  readonly items = computed(() => this.data()?.items ?? []);
  readonly waiting = computed(() => rideRefundsWaiting(this.counts()));
  readonly oldestAge = computed(() => rideSupportAge(this.translate, this.counts().oldestRequestedAtUtc, this.now()));
  readonly searchTooShort = computed(() => {
    const s = this.search().trim();
    return s.length > 0 && s.length < this.numberMin;
  });

  private loadSub: Subscription | null = null;
  private search$ = new Subject<string>();

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    const refresh = setInterval(() => this.autoRefresh(), REFRESH_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(tick);
      clearInterval(refresh);
    });
    this.search$.pipe(debounceTime(SEARCH_DEBOUNCE_MS), takeUntilDestroyed(this.destroyRef)).subscribe((v) => this.applySearch(v));
  }

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const s = readRefundsState(p);
      this.filter.set(s.status);
      this.number.set(s.number);
      if (this.search().trim() !== s.number && !this.searchTooShort()) this.search.set(s.number);
      this.pageNumber.set(s.page);
      this.load();
    });
  }

  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .list({ status: this.filter(), number: this.number() || null, pageNumber: this.pageNumber(), pageSize: RIDE_TRIP_REFUND_RULES.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.data.set(page);
          this.status.set('ready');
          this.now.set(Date.now());
          this.today.set(riyadhToday());
          this.waitingCount.emit(rideRefundsWaiting(page.counts));
          // The page emptied (e.g. its last request was decided): step back.
          if (!page.items.length && this.pageNumber() > 1) this.goPage(this.pageNumber() - 1);
        },
        error: (err) => {
          this.refreshing.set(false);
          // A failed background refresh keeps the list on screen.
          if (silent && this.status() === 'ready') return;
          const e = parseRideTripRefundError(err);
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  setFilter(f: RideTripRefundFilter): void {
    if (f === this.filter()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { status: f === RIDE_TRIP_REFUND_DEFAULT_FILTER ? null : f, page: null }, queryParamsHandling: 'merge' });
  }

  onSearchInput(value: string): void {
    this.search.set(value);
    this.search$.next(value);
  }

  /** Sends the search once it has 4 characters (the relay's minimum), or clears it. */
  applySearch(value: string): void {
    const v = value.trim().toUpperCase();
    if (v.length > 0 && v.length < this.numberMin) return;
    if (v === this.number()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { number: v || null, page: null }, queryParamsHandling: 'merge' });
  }

  clearSearch(): void {
    this.search.set('');
    this.applySearch('');
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  open(r: RideTripRefund): void {
    this.router.navigate(['refunds', r.refundId], { relativeTo: this.route });
  }

  onRowKey(event: KeyboardEvent, r: RideTripRefund): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(r);
    }
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  text(group: RideTripRefundTextGroup, key: string | null): string {
    return rideTripRefundText(this.translate, group, key);
  }

  shown(r: RideTripRefund): string {
    return rideTripRefundShownStatus(r);
  }

  owner(r: RideTripRefund): string | null {
    return rideTripRefundOwner(r);
  }

  /** The amount the row shows: the approved one once decided, else what the rider asked. */
  amount(r: RideTripRefund): string {
    return rideRefundAmount(r.approvedHalalas ?? r.requestedHalalas);
  }

  /** Approved for less than asked: the row says "of …". */
  partly(r: RideTripRefund): boolean {
    return r.approvedHalalas !== null && r.approvedHalalas !== r.requestedHalalas;
  }

  money(h: number | null): string {
    return rideRefundAmount(h);
  }

  reason(r: RideTripRefund): string {
    return r.reasonKey ? this.text('reason', r.reasonKey) : r.reasonText || '—';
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
