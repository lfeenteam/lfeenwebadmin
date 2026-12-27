import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { SingleDateCalendarComponent } from '../../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import {
  RIDE_MISMATCH_RULES, RIDE_MISMATCH_TRIP_STATUSES, RideMismatchPage, RideMismatchReport,
} from '../../../interfaces/ride-trip-mismatch.model';
import { RideTripMismatchApi } from '../../../services/ride-trip-mismatch.service';
import { RideMismatchError, parseRideMismatchError } from '../../../utils/ride-trip-mismatch-errors';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { isDay, riyadhToday } from '../../../utils/ride-trips-normalize';
import { rideTripTime } from '../../trips/ride-trips-format';
import { rideSafetyInitials } from '../../safety/ride-safety-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** The list re-reads itself this often while visible (the admin notification is the live signal). */
const REFRESH_MS = 60_000;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RideMismatchState {
  from: string | null;
  to: string | null;
  driverId: string | null;
  suspendedOnly: boolean;
  page: number;
  /** ?report=: the report a notification opened, marked in the list. */
  report: string | null;
}

/**
 * The tab's query (?from=&to=&driverId=&suspended=1&page=&report=). A day that isn't a real
 * yyyy-MM-dd and a captain id that isn't a GUID are dropped, so a hand-edited link never gets a 400.
 */
export function readMismatchState(p: Params): RideMismatchState {
  const day = (v: unknown) => (typeof v === 'string' && isDay(v) ? v : null);
  const driverId = typeof p['driverId'] === 'string' && GUID.test(p['driverId']) ? p['driverId'] : null;
  const page = Number(p['page']);
  return {
    from: day(p['from']),
    to: day(p['to']),
    driverId,
    suspendedOnly: p['suspended'] === '1' || p['suspended'] === 'true',
    page: Number.isInteger(page) && page > 1 ? page : 1,
    report: typeof p['report'] === 'string' && p['report'].trim() ? p['report'].trim() : null,
  };
}

/** Days from `from` to `to` inclusive; null when either is missing. */
export function mismatchRangeDays(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/**
 * TAS-3734: the "Car or captain mismatch" tab of the lost items & complaints page
 * (/d3/ride/support?tab=mismatch). Read-only: riders' reports that the car or captain who came
 * isn't the one the app showed, newest first, filtered by period (Riyadh days), captain and "it
 * suspended the captain". The rider shows by first name only, and the captain never sees a report.
 * A captain opens their page (where the reviewer can reinstate); a trip opens its page.
 */
@Component({
  selector: 'app-ride-trip-mismatch',
  standalone: true,
  imports: [MatMenuModule, TranslateModule, AppPluralPipe, TablerIconsModule, SingleDateCalendarComponent],
  templateUrl: './ride-trip-mismatch.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', './ride-trip-mismatch.component.scss'],
})
export class RideTripMismatchComponent implements OnInit {
  private api = inject(RideTripMismatchApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  readonly rules = RIDE_MISMATCH_RULES;

  readonly status = signal<PageStatus>('loading');
  readonly state = signal<RideMismatchState>(readMismatchState({}));
  readonly data = signal<RideMismatchPage | null>(null);
  readonly refreshing = signal(false);
  /** A refused filter: the message under the filters (the list is emptied). */
  readonly filterError = signal<RideMismatchError | null>(null);
  readonly today = signal(riyadhToday());

  readonly items = computed(() => this.data()?.items ?? []);
  readonly hasFilters = computed(() => {
    const s = this.state();
    return !!(s.from || s.to || s.driverId || s.suspendedOnly);
  });
  /** The captain the list is narrowed to, named from a row when the page shows one. */
  readonly captainName = computed(() => {
    const id = this.state().driverId;
    return id ? this.items().find((r) => r.driverId === id)?.driverName ?? null : null;
  });

  private loadSub: Subscription | null = null;

  constructor() {
    const refresh = setInterval(() => this.autoRefresh(), REFRESH_MS);
    this.destroyRef.onDestroy(() => clearInterval(refresh));
  }

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      this.state.set(readMismatchState(p));
      this.load();
    });
  }

  load(silent = false): void {
    const s = this.state();
    // The API's own rules, checked first so a wrong period never leaves the page.
    const days = mismatchRangeDays(s.from, s.to);
    if (days !== null && (days < 1 || days > RIDE_MISMATCH_RULES.maxRangeDays)) {
      this.loadSub?.unsubscribe();
      this.refreshing.set(false);
      this.filterError.set({
        target: 'filter', messageKey: days < 1 ? 'd3.ride.support.mismatch.errors.order' : 'd3.ride.support.mismatch.errors.range',
        apiMessage: null, errorCode: null, status: 0,
      });
      this.data.set(null);
      this.status.set('ready');
      return;
    }

    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .list({
        from: s.from, to: s.to, driverId: s.driverId, suspendedOnly: s.suspendedOnly,
        pageNumber: s.page, pageSize: RIDE_MISMATCH_RULES.pageSize,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.filterError.set(null);
          this.data.set(page);
          this.status.set('ready');
          this.today.set(riyadhToday());
          if (!page.items.length && s.page > 1) this.goPage(s.page - 1);
        },
        error: (err) => {
          this.refreshing.set(false);
          if (silent && this.status() === 'ready') return;
          const e = parseRideMismatchError(err);
          if (e.target === 'filter') {
            this.filterError.set(e);
            this.data.set(null);
            this.status.set('ready');
            return;
          }
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  // ── Filters (all in the URL, merged with ?tab=mismatch) ─────────────────────

  setFrom(value: string): void {
    this.patch({ from: isDay(value) ? value : null });
  }

  setTo(value: string): void {
    this.patch({ to: isDay(value) ? value : null });
  }

  setSuspendedOnly(on: boolean): void {
    this.patch({ suspended: on ? '1' : null });
  }

  clearCaptain(): void {
    this.patch({ driverId: null });
  }

  clearFilters(): void {
    this.patch({ from: null, to: null, driverId: null, suspended: null });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  /** The captain's page, where the reviewer sees the summary and can reinstate. */
  openCaptain(r: RideMismatchReport, event?: Event): void {
    event?.stopPropagation();
    if (r.driverId) this.router.navigate(['../captains', r.driverId], { relativeTo: this.route });
  }

  openTrip(r: RideMismatchReport, event?: Event): void {
    event?.stopPropagation();
    if (r.tripId) this.router.navigate(['../trips', r.tripId], { relativeTo: this.route });
  }

  private patch(params: Params): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { ...params, page: null, report: null }, queryParamsHandling: 'merge' });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  ref(id: string | null): string {
    return shortRef(id);
  }

  initials(name: string | null): string {
    return rideSafetyInitials(name);
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  /** A yyyy-MM-dd day as the other Ride filters show it ("22 ديسمبر 2026"). */
  dayLabel(day: string): string {
    const lang = this.isEnglish() ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  }

  isEnglish(): boolean {
    return this.translate.currentLang === 'en';
  }

  tripStatus(key: string | null): string {
    if (!key) return '—';
    return (RIDE_MISMATCH_TRIP_STATUSES as readonly string[]).includes(key)
      ? this.translate.instant(`d3.ride.support.mismatch.tripStatus.${key}`)
      : key;
  }

  errorText(e: RideMismatchError): string {
    return e.apiMessage ?? this.translate.instant(e.messageKey, { max: RIDE_MISMATCH_RULES.maxRangeDays });
  }

  isFocused(r: RideMismatchReport): boolean {
    return !!this.state().report && this.state().report === r.reportId;
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing() || this.filterError()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }
}
