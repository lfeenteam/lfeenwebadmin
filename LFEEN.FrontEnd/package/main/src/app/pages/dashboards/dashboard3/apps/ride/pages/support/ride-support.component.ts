import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';
import {
  RIDE_SUPPORT_DEFAULT_FILTER, RIDE_SUPPORT_FILTERS, RIDE_SUPPORT_KINDS, RIDE_SUPPORT_RULES, RideSupportCase, RideSupportFilter, RideSupportKindFilter, RideSupportPage,
} from '../../interfaces/ride-support.model';
import { RideRatingDisputesApi } from '../../services/ride-rating-disputes.service';
import { RIDE_SUPPORT_LOCAL_DATA, RideSupportApi, RideSupportListMemory } from '../../services/ride-support.service';
import { RideTripRefundsApi } from '../../services/ride-trip-refunds.service';
import { parseRideSupportError } from '../../utils/ride-support-errors';
import { shortRef } from '../../utils/ride-safety-normalize';
import { riyadhToday } from '../../utils/ride-trips-normalize';
import { rideTripTime } from '../trips/ride-trips-format';
import { rideSafetyInitials } from '../safety/ride-safety-format';
import { RideRatingDisputesComponent } from './disputes/ride-rating-disputes.component';
import { RideTripMismatchComponent } from './mismatch/ride-trip-mismatch.component';
import { RideTripRefundsComponent, rideRefundsWaiting } from './refunds/ride-trip-refunds.component';
import { RideSupportTextGroup, rideSupportAge, rideSupportHasAnswer, rideSupportText } from './ride-support-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/**
 * TAS-3679: the page's tabs (?tab=): the cases (default) and the captains' rating disputes.
 * TAS-3734: a third, read-only tab: riders' "car or captain does not match" reports.
 * TAS-4090: a fourth: riders' trip refund requests.
 */
export type RideSupportSection = 'cases' | 'disputes' | 'mismatch' | 'refunds';

export function readSupportSection(p: Params): RideSupportSection {
  return p['tab'] === 'disputes' || p['tab'] === 'mismatch' || p['tab'] === 'refunds' ? p['tab'] : 'cases';
}

/** The list re-reads itself this often while visible (there is no live event for new cases yet). */
const REFRESH_MS = 60_000;

/** ?status=, ?kind= and ?page= of the list; unknown values open the defaults. */
export function readSupportState(p: Params): { status: RideSupportFilter; kind: RideSupportKindFilter; page: number } {
  const status = RIDE_SUPPORT_FILTERS.includes(p['status']) ? (p['status'] as RideSupportFilter) : RIDE_SUPPORT_DEFAULT_FILTER;
  const kind = RIDE_SUPPORT_KINDS.includes(p['kind']) ? (p['kind'] as RideSupportKindFilter) : 'all';
  const page = Number(p['page']);
  return { status, kind, page: Number.isInteger(page) && page > 1 ? page : 1 };
}

/** TAS-3818: ?awaiting=1 shows only the open cases waiting for a support reply (with the status and kind filters). */
export function readSupportAwaiting(p: Params): boolean {
  return p['awaiting'] === '1' || p['awaiting'] === 'true';
}

/**
 * TAS-3673: Lfeen Ride lost items & complaints after a trip (sidebar key ride-support, route
 * /d3/ride/support). Open cases first (the one waiting longest on top), as the relay orders them.
 * The counts cover every case whatever the tab. A row opens the case, where an admin with
 * RideSupport.Manage takes it and closes it. Reloads every minute while visible.
 *
 * TAS-3679: a second tab (?tab=disputes) holds the captains' rating disputes
 * (RideRatingDisputesComponent); the cases aren't loaded while it shows. Its open count shows on
 * the tab from a one-row request, so it is known on the cases tab too.
 *
 * TAS-3818: "Waiting for reply" (?awaiting=1, the relay's awaitingReply=true) keeps only the open
 * cases whose reporter wrote last; a row shows how many of their messages wait. The filter shows
 * only when the relay sends counts.awaitingReply.
 */
@Component({
  selector: 'app-ride-support',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, AppPluralPipe, RideRatingDisputesComponent, RideTripMismatchComponent, RideTripRefundsComponent],
  templateUrl: './ride-support.component.html',
  // The SOS list's look (cards, tabs, table) is reused as it is; this page only adds its own bits.
  styleUrls: ['../safety/ride-safety.component.scss', './ride-support.component.scss'],
})
export class RideSupportComponent implements OnInit {
  private api = inject(RideSupportApi);
  private disputesApi = inject(RideRatingDisputesApi);
  /** TAS-4090: optional, so a host without the refunds relay (or a test) keeps the page as it was. */
  private refundsApi = inject(RideTripRefundsApi, { optional: true });
  private memory = inject(RideSupportListMemory);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private core = inject(CoreService);
  private destroyRef = inject(DestroyRef);

  readonly localData = RIDE_SUPPORT_LOCAL_DATA;
  /** The page language; read by the computed texts so they follow a switch from the header. */
  readonly lang = signal(this.core.getLanguage());
  readonly filters = RIDE_SUPPORT_FILTERS;
  readonly kinds = RIDE_SUPPORT_KINDS;

  readonly section = signal<RideSupportSection>('cases');
  /** Open rating disputes, for the tab's badge; null until known (or when it can't be read). */
  readonly disputesOpen = signal<number | null>(null);
  /** TAS-4090: refunds waiting on support, for the tab's badge; null until known (or when it can't be read). */
  readonly refundsWaiting = signal<number | null>(null);
  readonly hasRefunds = !!this.refundsApi;

  readonly status = signal<PageStatus>('loading');
  readonly filter = signal<RideSupportFilter>(RIDE_SUPPORT_DEFAULT_FILTER);
  readonly kind = signal<RideSupportKindFilter>('all');
  readonly awaiting = signal(false);
  readonly pageNumber = signal(1);
  readonly data = signal<RideSupportPage | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  readonly counts = computed(() => this.data()?.counts ?? { open: 0, inReview: 0, openLostItems: 0, openComplaints: 0, oldestOpenAtUtc: null, awaitingReply: null });
  readonly items = computed(() => this.data()?.items ?? []);
  readonly oldestAge = computed(() => (this.lang(), rideSupportAge(this.translate, this.counts().oldestOpenAtUtc, this.now())));
  /** The oldest open case on this page (the strip's "Open" button), when the page shows it. */
  readonly oldestOpen = computed(() => this.items().find((c) => c.statusKey === 'open') ?? null);

  private loadSub: Subscription | null = null;
  private disputesSub: Subscription | null = null;
  private refundsSub: Subscription | null = null;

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
      this.memory.params.set(p);
      const asked = readSupportSection(p);
      // TAS-4090: without the refunds source the tab isn't there; its link opens the cases.
      const section: RideSupportSection = asked === 'refunds' && !this.hasRefunds ? 'cases' : asked;
      const sectionChanged = section !== this.section();
      this.section.set(section);
      // The disputes and mismatch tabs load themselves (RideRatingDisputesComponent, RideTripMismatchComponent).
      if (section !== 'cases') {
        this.loadSub?.unsubscribe();
        return;
      }
      const s = readSupportState(p);
      this.filter.set(s.status);
      this.kind.set(s.kind);
      this.awaiting.set(readSupportAwaiting(p));
      this.pageNumber.set(s.page);
      this.load();
      if (sectionChanged || this.disputesOpen() === null) this.countDisputes();
      if (sectionChanged || this.refundsWaiting() === null) this.countRefunds();
    });

    // A language switch from the header: the words the server writes (category, status, outcome)
    // come in the request's language, so the list is read again, keeping it on screen meanwhile.
    languageSwitches(this.translate, this.core.getLanguage())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((lang) => {
        this.lang.set(lang);
        if (this.section() === 'cases') this.load(this.status() === 'ready');
      });
  }

  /** TAS-3679: switches the tab; each tab starts on its own default filters. */
  setSection(s: RideSupportSection): void {
    if (s === this.section()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: s === 'cases' ? null : s, status: null, kind: null, awaiting: null, page: null } });
  }

  /** The open rating disputes for the tab's badge (one row asked; only `counts` is read). */
  countDisputes(): void {
    this.disputesSub?.unsubscribe();
    this.disputesSub = this.disputesApi
      .list({ status: 'open', pageNumber: 1, pageSize: 1 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => this.disputesOpen.set(page.counts.open),
        // No permission or no relay: the tab simply shows no badge; the tab itself explains.
        error: () => this.disputesOpen.set(null),
      });
  }

  /** TAS-4090: the refunds waiting on support for the tab's badge (one row asked; only `counts` is read). */
  countRefunds(): void {
    if (!this.refundsApi) return;
    this.refundsSub?.unsubscribe();
    this.refundsSub = this.refundsApi
      .list({ status: 'active', pageNumber: 1, pageSize: 1 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => this.refundsWaiting.set(rideRefundsWaiting(page.counts)),
        // No permission or no relay: the tab simply shows no badge; the tab itself explains.
        error: () => this.refundsWaiting.set(null),
      });
  }

  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .list({ status: this.filter(), kind: this.kind(), pageNumber: this.pageNumber(), pageSize: RIDE_SUPPORT_RULES.pageSize, awaitingReply: this.awaiting() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.data.set(page);
          this.status.set('ready');
          this.now.set(Date.now());
          this.today.set(riyadhToday());
          // The page emptied (e.g. its last case was closed): step back.
          if (!page.items.length && this.pageNumber() > 1) this.goPage(this.pageNumber() - 1);
        },
        error: (err) => {
          this.refreshing.set(false);
          // A failed background refresh keeps the list on screen.
          if (silent && this.status() === 'ready') return;
          const e = parseRideSupportError(err);
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  setFilter(f: RideSupportFilter): void {
    if (f === this.filter()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { status: f === RIDE_SUPPORT_DEFAULT_FILTER ? null : f, page: null }, queryParamsHandling: 'merge' });
  }

  setKind(k: RideSupportKindFilter): void {
    if (k === this.kind()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { kind: k === 'all' ? null : k, page: null }, queryParamsHandling: 'merge' });
  }

  /** TAS-3818: only the cases waiting for a support reply; off stays out of the URL. */
  setAwaiting(on: boolean): void {
    if (on === this.awaiting()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { awaiting: on ? '1' : null, page: null }, queryParamsHandling: 'merge' });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  open(c: RideSupportCase): void {
    this.router.navigate([c.caseId], { relativeTo: this.route });
  }

  /** The trip's own page (/d3/ride/trips/:tripId), without opening the case under it. */
  openTrip(c: RideSupportCase, event: Event): void {
    event.stopPropagation();
    if (c.tripId) this.router.navigate(['../trips', c.tripId], { relativeTo: this.route });
  }

  onRowKey(event: KeyboardEvent, c: RideSupportCase): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(c);
    }
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  ref(id: string): string {
    return shortRef(id);
  }

  text(group: RideSupportTextGroup, key: string | null): string {
    return rideSupportText(this.translate, group, key);
  }

  category(c: RideSupportCase): string | null {
    return c.categoryText || (c.categoryKey ? this.text('category', c.categoryKey) : null);
  }

  outcome(c: RideSupportCase): string {
    return c.outcomeText || this.text('outcome', c.outcomeKey);
  }

  hasAnswer(c: RideSupportCase): boolean {
    return rideSupportHasAnswer(c.kind, c.reporterRole);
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
    if (this.section() !== 'cases' || this.status() !== 'ready' || this.refreshing()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
    this.countDisputes();
    this.countRefunds();
  }
}
