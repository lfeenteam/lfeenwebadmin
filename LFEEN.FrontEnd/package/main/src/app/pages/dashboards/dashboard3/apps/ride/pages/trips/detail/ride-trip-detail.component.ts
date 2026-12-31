import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../../services/login/login.service';
import { RIDE_TRIP_LIVE_STATUSES, RIDE_TRIP_UNCOMPLETED_END_STATUSES, RIDE_TRIPS_RULES, RideTripDetail, RideTripEvent, RideTripOffer } from '../../../interfaces/ride-trips.model';
import { RIDE_TRIPS_LOCAL_DATA, RideTripsApi, RideTripsListMemory, rideCategoryName } from '../../../services/ride-trips.service';
import { parseRideTripsError } from '../../../utils/ride-trips-errors';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import {
  rideTripDistance, rideTripDuration, rideTripReason, rideTripStatusLabel, rideTripStatusTone, rideTripText, rideTripTime,
} from '../ride-trips-format';
import { RideTripMapComponent } from './ride-trip-map.component';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { RideTripPassengerComponent } from '../../../components/ride-trip-passenger.component';
import { RideTripAccidentsComponent } from '../../../components/ride-trip-accidents.component';
import { RideTripChatComponent } from '../chat/ride-trip-chat.component';
import { RideTripChatReportsMemory } from '../../../services/ride-trip-chat.service';
import { rideRatingExclusionHint, rideRatingExclusionText } from '../../support/disputes/ride-rating-disputes-format';

type PageStatus = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'unavailable' | 'error';

/** A running trip refreshes on its own (location, ETA, status). */
const LIVE_REFRESH_MS = 20_000;
const QUICK_REASONS = ['riderReport', 'driverReport', 'accident', 'authorities'] as const;
/** How long the copy button says "Copied". */
const COPIED_MS = 2000;

/**
 * TAS-3596: one Lfeen Ride trip (trips/:tripId): rider, captain and car, the captain's last
 * location, the fare, the status history, the offers sent to captains and the rider's rating.
 * "Emergency end" shows when the relay says the trip allows it (canEndForEmergency) and the admin
 * holds RideTrips.Manage; it asks to confirm with a reason ("cannot be undone"). The relay is the
 * judge: a trip that moved on meanwhile answers TRIP_INVALID_TRANSITION, and the page reloads.
 */
@Component({
  selector: 'app-ride-trip-detail',
  standalone: true,
  imports: [
    A11yModule, TranslateModule, AppPluralPipe, TablerIconsModule, RideTripMapComponent, RideRiyalComponent, RideTripChatComponent, RideTripPassengerComponent,
    RideTripAccidentsComponent,
  ],
  templateUrl: './ride-trip-detail.component.html',
  styleUrl: './ride-trip-detail.component.scss',
})
export class RideTripDetailComponent implements OnInit {
  private api = inject(RideTripsApi);
  private memory = inject(RideTripsListMemory);
  private reportsMemory = inject(RideTripChatReportsMemory);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_TRIPS_LOCAL_DATA;
  readonly reasonMax = RIDE_TRIPS_RULES.reasonMax;
  readonly quickReasons = QUICK_REASONS;

  readonly tripId = signal('');
  readonly status = signal<PageStatus>('loading');
  readonly detail = signal<RideTripDetail | null>(null);
  readonly refreshing = signal(false);
  /** The copy button shows "Copied" for a moment after a click. */
  readonly copied = signal(false);
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  readonly endOpen = signal(false);
  readonly reasonText = signal('');
  readonly reasonError = signal<string | null>(null);
  readonly dialogError = signal<string | null>(null);
  readonly busy = signal(false);

  readonly canManage = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideTrips.Manage'));
  readonly canEnd = computed(() => !!this.detail()?.canEndForEmergency && this.canManage());
  /** TAS-3687: the money card's rule links to the commission page for admins who can open it. */
  readonly canViewCommission = computed(() => this.localData || hasPermission(this.login.permissions(), 'RidePricing.View'));
  /** The trip allows an emergency end but this admin may only view. */
  readonly viewOnly = computed(() => !!this.detail()?.canEndForEmergency && !this.canManage());
  readonly isLive = computed(() => RIDE_TRIP_LIVE_STATUSES.includes(this.detail()?.trip.statusKey ?? ''));
  /**
   * BUG-4662: the trip ended without completing and nothing was charged — it will never be, so
   * the card doesn't say "not charged yet" and hides the breakdown (no captain's net is owed).
   */
  readonly endedUncharged = computed(() => {
    const d = this.detail();
    return !!d?.money && !d.money.charged && RIDE_TRIP_UNCOMPLETED_END_STATUSES.includes(d.trip.statusKey);
  });
  /** The money card's charge label: charged / not charged yet / not charged with why the trip ended. */
  readonly chargeKey = computed(() => {
    const d = this.detail();
    if (d?.money?.charged) return 'd3.ride.trips.detail.money.charged';
    if (!this.endedUncharged()) return 'd3.ride.trips.detail.money.notCharged';
    const key = d!.trip.statusKey;
    if (key === 'cancelled') return 'd3.ride.trips.detail.money.notChargedCancelled';
    if (key === 'no_show') return 'd3.ride.trips.detail.money.notChargedNoShow';
    return 'd3.ride.trips.detail.money.notChargedEnded';
  });
  readonly shortId = computed(() => this.tripId().replace(/-/g, '').slice(0, 8).toUpperCase());
  readonly today = signal(riyadhToday());

  /** The page language as a signal, so texts worked out in computed() follow a language change. */
  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  /** Status history, oldest first, each with its words ready (redone when the language changes). */
  readonly timeline = computed(() => {
    this.lang();
    const events = this.detail()?.events ?? [];
    // Each step's dot takes the colour of the status it reached (same palette as the badges).
    return events.map((e, i) => ({
      ...e, title: this.eventTitle(e), reason: this.reason(e.reason, e.reasonText), last: i === events.length - 1, tone: rideTripStatusTone(e.to),
    }));
  });

  /** The address card the admin points at: the map goes to that end of the trip. */
  readonly mapFocus = signal<'pickup' | 'dropoff' | null>(null);
  /**
   * History steps from this index on came with the last refresh of a running trip: they show once
   * with a soft highlight. Nothing is "new" on the first load of a trip.
   */
  readonly newFrom = signal(Number.POSITIVE_INFINITY);
  private seenSteps: { trip: string; steps: number } | null = null;
  private readonly markNewSteps = effect(() => {
    const d = this.detail();
    const steps = this.timeline().length;
    if (!d) return;
    untracked(() => {
      const trip = d.trip.tripId;
      if (this.seenSteps?.trip === trip && steps > this.seenSteps.steps) this.newFrom.set(this.seenSteps.steps);
      else if (this.seenSteps?.trip !== trip) this.newFrom.set(Number.POSITIVE_INFINITY);
      this.seenSteps = { trip, steps };
    });
  });

  /** Points the map at one end of the trip, when that end is on the map. */
  pointMap(kind: 'pickup' | 'dropoff' | null): void {
    const t = this.detail()?.trip;
    this.mapFocus.set(kind && t?.[kind] ? kind : null);
  }

  readonly offerWaves = computed(() => new Set((this.detail()?.offers ?? []).map((o) => o.waveNumber ?? 1)).size);

  readonly vehicleText = computed(() => {
    const v = this.detail()?.trip.vehicle;
    if (!v) return '';
    return [[v.make, v.model].filter(Boolean).join(' '), v.color, v.year ? String(v.year) : null].filter(Boolean).join(' · ');
  });

  readonly plate = computed(() => this.detail()?.trip.vehicle?.plateNumber ?? null);

  /** TAS-3664: the trip's chat (side panel). Opens by itself with ?chat=1 (from a report). */
  readonly chatOpen = signal(false);
  /** driverId → name for the chat's tabs: the trip's captain and the captains it was offered to. */
  readonly captains = computed<Record<string, string>>(() => {
    const d = this.detail();
    const out: Record<string, string> = {};
    for (const o of d?.offers ?? []) if (o.driver?.driverId && o.driver.name) out[o.driver.driverId] = o.driver.name;
    if (d?.driver?.driverId && d.driver.name) out[d.driver.driverId] = d.driver.name;
    return out;
  });
  readonly stars = [1, 2, 3, 4, 5];

  private liveTimer: ReturnType<typeof setInterval> | undefined;
  private loadSub: Subscription | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      clearInterval(this.liveTimer);
      clearTimeout(this.copiedTimer);
    });
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(map((p) => p.get('tripId') ?? ''), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        this.tripId.set(id);
        this.detail.set(null);
        this.chatOpen.set(false);
        this.load();
      });
    // TAS-3664: "Open the chat" on a report lands here with ?chat=1.
    if (this.route.snapshot?.queryParamMap?.get('chat') === '1') this.chatOpen.set(true);
    this.liveTimer = setInterval(() => this.autoRefresh(), LIVE_REFRESH_MS);
    if (this.memory.categories() === null) {
      this.api.categories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((list) => this.memory.categories.set(list));
    }
    // Names and texts come in the request's language: ask again, quietly, when the language changes.
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.status() === 'ready') this.load(true);
    });
  }

  load(silent = false): void {
    if (!silent) this.status.set('loading');
    else this.refreshing.set(true);
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .get(this.tripId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.refreshing.set(false);
          this.detail.set(d);
          this.status.set('ready');
          this.today.set(riyadhToday());
        },
        error: (err) => {
          this.refreshing.set(false);
          // A silent refresh that fails keeps the trip on screen.
          if (silent && this.status() === 'ready') return;
          const e = parseRideTripsError(err);
          this.status.set(
            e.target === 'notFound' ? 'notFound'
            : e.target === 'forbidden' ? 'forbidden'
            : e.target === 'unavailable' ? 'unavailable'
            : 'error'
          );
        },
      });
  }

  back(): void {
    // TAS-3664: a trip opened from a report goes back to the reports tab, as it was.
    if (this.route.snapshot?.queryParamMap?.get('from') === 'reports') {
      this.router.navigate(['..', 'reports'], { relativeTo: this.route, queryParams: this.reportsMemory.params() });
      return;
    }
    this.router.navigate(['..'], { relativeTo: this.route, queryParams: this.memory.params() });
  }

  // ── Commission (TAS-3687) ───────────────────────────────────────────────────

  /** "Zone + category · v1" for the rule fixed on the trip; '' when none. */
  commissionRuleText(scopeKey: string | null, version: number | null): string {
    if (!scopeKey) return '';
    const scope = this.translate.instant(`d3.ride.commission.scope.${scopeKey}`);
    return version ? `${scope} · v${version}` : scope;
  }

  /**
   * The commission page, on the rules tab with this rule's versions open.
   * BUG-5000: the ".." stay in ONE string. Angular reads ".." only in the first command; a second
   * '..' command became a literal segment (trips/../pricing/commission), which no route matches,
   * so the wildcard sent the admin to the error page. trips/:tripId → ../.. → ride.
   */
  openCommissionRule(ruleId: string | null): void {
    this.router.navigate(['../../pricing/commission'], { relativeTo: this.route, queryParams: { tab: 'rules', rule: ruleId } });
  }

  // ── Chat (TAS-3664) ─────────────────────────────────────────────────────────

  openChat(): void {
    this.chatOpen.set(true);
  }

  closeChat(): void {
    this.chatOpen.set(false);
    // Drop ?chat=1 so a reload doesn't reopen it (?from stays for "Back").
    if (this.route.snapshot?.queryParamMap?.get('chat')) {
      this.router.navigate([], { relativeTo: this.route, queryParams: { chat: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('.rtd-chat-btn')?.focus());
  }

  /** Copies the full trip id; the button itself says "Copied" for a moment (no toast). */
  copyId(): void {
    const id = this.tripId();
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(id).then(() => {
      clearTimeout(this.copiedTimer);
      this.copied.set(true);
      this.copiedTimer = setTimeout(() => this.copied.set(false), COPIED_MS);
    }, () => {});
  }

  // ── Emergency end ───────────────────────────────────────────────────────────

  openEnd(): void {
    if (!this.canEnd()) return;
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.reasonError.set(null);
    this.dialogError.set(null);
    this.endOpen.set(true);
  }

  closeEnd(): void {
    if (this.busy()) return;
    this.endOpen.set(false);
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  pickReason(key: (typeof QUICK_REASONS)[number]): void {
    this.reasonText.set(this.translate.instant(`d3.ride.trips.end.quick.${key}`));
    this.reasonError.set(null);
  }

  onReasonInput(value: string): void {
    this.reasonText.set(value);
    if (this.reasonError()) this.reasonError.set(null);
  }

  submitEnd(): void {
    if (this.busy()) return;
    const reason = this.reasonText().trim();
    if (!reason) {
      this.reasonError.set(this.translate.instant('d3.ride.trips.errors.reasonRequired'));
      this.focusReason();
      return;
    }
    if (reason.length > this.reasonMax) {
      this.reasonError.set(this.translate.instant('d3.ride.trips.errors.reasonTooLong'));
      this.focusReason();
      return;
    }
    this.busy.set(true);
    this.dialogError.set(null);
    this.api
      .emergencyEnd(this.tripId(), reason)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.busy.set(false);
          this.detail.set(d);
          this.reasonText.set('');
          this.endOpen.set(false);
          this.toastr.success(this.translate.instant('d3.ride.trips.end.done', { id: this.shortId() }));
          queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('.rtd-ended')?.focus());
        },
        error: (err) => {
          this.busy.set(false);
          const e = parseRideTripsError(err);
          if (e.target === 'reason') {
            this.reasonError.set(this.translate.instant(e.messageKey));
            this.focusReason();
          } else if (e.target === 'transition') {
            // The trip moved on (it ended, or the captain left): show it as it is now.
            this.endOpen.set(false);
            this.toastr.warning(this.translate.instant(e.messageKey));
            this.load(true);
          } else if (e.target === 'notFound' || e.target === 'unavailable') {
            this.endOpen.set(false);
            this.status.set(e.target);
          } else {
            this.dialogError.set(this.translate.instant(e.messageKey));
          }
        },
      });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.endOpen()) this.closeEnd();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  statusLabel(key: string, text?: string | null): string {
    return rideTripStatusLabel(this.translate, key, text);
  }

  statusTone(key: string): string {
    return rideTripStatusTone(key);
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  text(group: 'payment' | 'actor' | 'offer' | 'tag', key: string | null): string {
    return rideTripText(this.translate, group, key);
  }

  /**
   * BUG-4663 / BUG-5252: a reason in words — the relay's own words when it sends them, else our
   * translation of the key ("changed_mind" → "Changed their mind"); free text as written.
   */
  reason(value: string | null | undefined, text?: string | null): string {
    return rideTripReason(this.translate, value, text);
  }

  /** TAS-3679: why the rating doesn't count (harsh_rater | support_case | dispute), short and in a sentence. */
  exclusion(key: string | null): string {
    return rideRatingExclusionText(this.translate, key);
  }

  exclusionHint(key: string | null): string {
    return rideRatingExclusionHint(this.translate, key);
  }

  /** "Yesterday 10:12" / "10:12": when the rating stopped counting. */
  excludedWhen(utc: string | null): string {
    const t = this.time(utc);
    return [t.day, t.time].filter(Boolean).join(' ');
  }

  /** The trip's category: the name the trip itself sends, else the categories list, else the key. */
  categoryName(): string {
    const t = this.detail()?.trip;
    if (!t) return '—';
    return t.categoryName || rideCategoryName(this.memory.categories(), t.categoryKey, this.translate.currentLang);
  }

  duration(seconds: number | null): string {
    return rideTripDuration(this.translate, seconds);
  }

  distance(meters: number | null): string {
    return rideTripDistance(this.translate, meters);
  }

  fare(h: number | null): string {
    return h === null ? '—' : (h / 100).toFixed(2);
  }

  offerTone(o: RideTripOffer): string {
    return `is-${o.status}`;
  }

  /** "How long ago" for the last location; null when unknown. */
  ago(utc: string | null): string {
    const t = Date.parse(utc ?? '');
    if (Number.isNaN(t)) return '';
    const seconds = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (seconds < 60) return this.translate.instant('d3.ride.trips.detail.ago.seconds', { n: seconds });
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return this.translate.instant('d3.ride.trips.detail.ago.minutes', { n: minutes });
    return this.time(utc).full;
  }

  initial(name: string | null | undefined): string {
    return (name ?? '').trim().charAt(0) || '؟';
  }

  /** "From → to" arrow pointing the way the text reads (← in Arabic, → in English). */
  arrow(): string {
    return this.translate.currentLang === 'en' ? '→' : '←';
  }

  private eventTitle(e: RideTripEvent): string {
    const to = this.statusLabel(e.to);
    // BUG-4663: a change within the same status (e.g. the destination changed mid-ride) isn't "X → X".
    return e.from && e.from !== e.to ?`${this.statusLabel(e.from)} ${this.arrow()} ${to}` : to;
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || !this.isLive() || this.endOpen() || this.refreshing()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }

  private focusReason(): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('#rtd-reason')?.focus());
  }
}
