import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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
import { RIDE_SAFETY_OUTCOMES, RIDE_SAFETY_RULES, RideSafetyDetail, RideSafetyEvent } from '../../../interfaces/ride-safety.model';
import { RIDE_TRIP_LIVE_STATUSES, RIDE_TRIPS_RULES } from '../../../interfaces/ride-trips.model';
import { RIDE_SAFETY_LOCAL_DATA, RideSafetyApi, RideSafetyListMemory } from '../../../services/ride-safety.service';
import { RideSosAlertService } from '../../../services/ride-sos-alert.service';
import { RideTripsApi } from '../../../services/ride-trips.service';
import { parseRideSafetyError } from '../../../utils/ride-safety-errors';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { parseRideTripsError } from '../../../utils/ride-trips-errors';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { RideTripPassengerComponent } from '../../../components/ride-trip-passenger.component';
import { RideTripAccidentsComponent } from '../../../components/ride-trip-accidents.component';
import { RideTripMapComponent } from '../../trips/detail/ride-trip-map.component';
import { rideTripStatusLabel, rideTripStatusTone, rideTripText, rideTripTime } from '../../trips/ride-trips-format';
import { rideSafetyAlertError, rideSafetyInitials, rideSafetyText, rideSafetyWait, rideSafetyWindow } from '../ride-safety-format';

type PageStatus = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'unavailable' | 'error';

/** An unresolved report refreshes on its own (alerts, captain's location, someone else's action). */
const REFRESH_MS = 15_000;
const QUICK_REASONS = ['riderReport', 'driverReport', 'accident', 'authorities'] as const;

interface EventView {
  title: string;
  detail: string | null;
  quote: string | null;
  icon: string;
  tone: 'red' | 'amber' | 'green' | 'blue' | 'plain';
  actor: string | null;
  at: string | null;
}

/**
 * TAS-3659: one SOS report (sos/:incidentId): who reported it and when, where (the phone or the
 * captain's last point), the alerts sent to the operations chat, its history, and the trip with its
 * map. Admins with RideSafety.Manage acknowledge it (stops the repeated alerts) and close it with an
 * outcome and a required note (≤ 1000). "Emergency end" is the trips page's action (RideTrips.Manage
 * and the trip's canEndForEmergency). The relay is the judge: a report closed meanwhile answers
 * SAFETY_INCIDENT_ALREADY_RESOLVED and the page reloads.
 */
@Component({
  selector: 'app-ride-safety-detail',
  standalone: true,
  imports: [
    A11yModule, TranslateModule, AppPluralPipe, TablerIconsModule, RideTripMapComponent, RideRiyalComponent, RideTripPassengerComponent,
    RideTripAccidentsComponent,
  ],
  templateUrl: './ride-safety-detail.component.html',
  styleUrl: './ride-safety-detail.component.scss',
})
export class RideSafetyDetailComponent implements OnInit {
  private api = inject(RideSafetyApi);
  private tripsApi = inject(RideTripsApi);
  private alerts = inject(RideSosAlertService);
  private memory = inject(RideSafetyListMemory);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_SAFETY_LOCAL_DATA;
  readonly noteMax = RIDE_SAFETY_RULES.noteMax;
  readonly reasonMax = RIDE_TRIPS_RULES.reasonMax;
  readonly windowMinutes = RIDE_SAFETY_RULES.unacknowledgedMinutes;
  readonly quickReasons = QUICK_REASONS;

  readonly incidentId = signal('');
  readonly status = signal<PageStatus>('loading');
  readonly detail = signal<RideSafetyDetail | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  readonly acking = signal(false);

  readonly resolveOpen = signal(false);
  readonly outcome = signal<string | null>(null);
  readonly note = signal('');
  readonly outcomeError = signal<string | null>(null);
  readonly noteError = signal<string | null>(null);
  readonly resolveError = signal<string | null>(null);
  readonly resolving = signal(false);

  readonly endOpen = signal(false);
  readonly reasonText = signal('');
  readonly reasonError = signal<string | null>(null);
  readonly endError = signal<string | null>(null);
  readonly ending = signal(false);

  readonly canManage = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideSafety.Manage'));
  readonly canManageTrips = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideTrips.Manage'));
  readonly incident = computed(() => this.detail()?.incident ?? null);
  readonly trip = computed(() => this.detail()?.trip ?? null);
  readonly showAck = computed(() => !!this.detail()?.canAcknowledge && this.canManage());
  readonly showResolve = computed(() => !!this.detail()?.canResolve && this.canManage());
  readonly showEnd = computed(() => !!this.trip()?.canEndForEmergency && this.canManageTrips());
  /** The report can still be acted on, but this admin may only view it. */
  readonly viewOnly = computed(() => !this.canManage() && (!!this.detail()?.canAcknowledge || !!this.detail()?.canResolve));
  readonly ref = computed(() => shortRef(this.incidentId()));
  readonly tripRef = computed(() => shortRef(this.incident()?.tripId));
  readonly tripLive = computed(() => RIDE_TRIP_LIVE_STATUSES.includes(this.trip()?.trip.statusKey ?? ''));

  readonly waited = computed(() => rideSafetyWait(this.translate, this.incident()?.reportedAtUtc ?? null, this.now()));
  readonly window = computed(() => rideSafetyWindow(this.incident()?.reportedAtUtc ?? null, this.now()));

  /** Google Maps at the report's location (the phone's, or the captain's last point). */
  readonly sosMapLink = computed(() => {
    const i = this.incident();
    return i && i.latitude !== null && i.longitude !== null ? `https://www.google.com/maps?q=${i.latitude},${i.longitude}` : null;
  });

  /** No more alerts go out: the report was acknowledged or closed, or no next alert is planned. */
  readonly alertsStopped = computed(() => {
    const i = this.incident();
    return !i || i.statusKey !== 'open' || !i.nextAlertAtUtc;
  });

  readonly nextAlert = computed(() => {
    const i = this.incident();
    if (!i || i.statusKey !== 'open' || !i.nextAlertAtUtc) return this.translate.instant('d3.ride.safety.detail.nextStopped');
    const ms = Date.parse(i.nextAlertAtUtc) - this.now();
    if (Number.isNaN(ms)) return '—';
    if (ms <= 0) return this.translate.instant('d3.ride.safety.detail.nextDue');
    return this.translate.instant('d3.ride.safety.detail.nextIn', { n: Math.ceil(ms / 1000) });
  });

  readonly timeline = computed<EventView[]>(() => {
    const events = this.detail()?.events ?? [];
    // A reopened report can be closed more than once; the report's outcome belongs to the last close.
    let lastResolved = -1;
    events.forEach((e, n) => { if (e.kind === 'resolved') lastResolved = n; });
    return events.map((e, n) => this.eventView(e, n === lastResolved));
  });

  readonly vehicleText = computed(() => {
    const v = this.trip()?.trip.vehicle;
    if (!v) return '';
    return [[v.make, v.model].filter(Boolean).join(' '), v.color].filter(Boolean).join(' · ');
  });

  private loadSub: Subscription | null = null;
  private seenReports = this.alerts.reports();
  private returnFocus: HTMLElement | null = null;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 1000);
    const refresh = setInterval(() => this.autoRefresh(), REFRESH_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(tick);
      clearInterval(refresh);
    });
    // Another new report doesn't change this one, but a press again on it arrives the same way.
    effect(() => {
      const n = this.alerts.reports();
      untracked(() => {
        if (n === this.seenReports) return;
        this.seenReports = n;
        this.autoRefresh();
      });
    });
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(map((p) => p.get('incidentId') ?? ''), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        this.incidentId.set(id);
        this.detail.set(null);
        this.load();
      });
  }

  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .get(this.incidentId())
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
          if (silent && this.status() === 'ready') return;
          const e = parseRideSafetyError(err);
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
    this.router.navigate(['..'], { relativeTo: this.route, queryParams: this.memory.params() });
  }

  /** The trip's own page (/d3/ride/trips/:tripId): offers, rating, money. */
  openTrip(): void {
    const id = this.trip()?.trip.tripId || this.incident()?.tripId;
    if (id) this.router.navigate(['../../trips', id], { relativeTo: this.route });
  }

  // ── Acknowledge ─────────────────────────────────────────────────────────────

  acknowledge(): void {
    if (!this.showAck() || this.acking()) return;
    this.acking.set(true);
    this.api
      .acknowledge(this.incidentId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.acking.set(false);
          this.toastr.success(this.translate.instant('d3.ride.safety.acked', { id: this.ref() }));
          this.load(true);
        },
        error: (err) => {
          this.acking.set(false);
          const e = parseRideSafetyError(err);
          this.toastr.error(this.translate.instant(e.messageKey));
          if (e.target === 'resolved') this.load(true);
          else if (e.target === 'notFound') this.status.set('notFound');
        },
      });
  }

  // ── Resolve ─────────────────────────────────────────────────────────────────

  openResolve(): void {
    if (!this.showResolve()) return;
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.outcomeError.set(null);
    this.noteError.set(null);
    this.resolveError.set(null);
    this.resolveOpen.set(true);
  }

  closeResolve(): void {
    if (this.resolving()) return;
    this.resolveOpen.set(false);
    this.restoreFocus();
  }

  pickOutcome(key: string): void {
    this.outcome.set(key);
    this.outcomeError.set(null);
  }

  onNoteInput(value: string): void {
    this.note.set(value);
    if (this.noteError()) this.noteError.set(null);
  }

  submitResolve(): void {
    if (this.resolving()) return;
    const outcome = this.outcome();
    const note = this.note().trim();
    this.outcomeError.set(outcome ? null : this.translate.instant('d3.ride.safety.errors.outcomeRequired'));
    this.noteError.set(
      !note ? this.translate.instant('d3.ride.safety.errors.noteRequired')
      : note.length > this.noteMax ? this.translate.instant('d3.ride.safety.errors.noteTooLong')
      : null
    );
    if (!outcome || this.noteError()) {
      this.focus(!outcome ? '.rsd-outcome input' : '#rsd-note');
      return;
    }
    this.resolving.set(true);
    this.resolveError.set(null);
    this.api
      .resolve(this.incidentId(), outcome, note)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.resolving.set(false);
          this.resolveOpen.set(false);
          this.outcome.set(null);
          this.note.set('');
          this.toastr.success(this.translate.instant('d3.ride.safety.detail.resolve.done', { id: this.ref() }));
          this.load(true);
        },
        error: (err) => {
          this.resolving.set(false);
          const e = parseRideSafetyError(err);
          if (e.target === 'outcome') {
            this.outcomeError.set(this.translate.instant(e.messageKey));
          } else if (e.target === 'note') {
            this.noteError.set(this.translate.instant(e.messageKey));
            this.focus('#rsd-note');
          } else if (e.target === 'resolved') {
            // Someone closed it meanwhile: show it as it is now.
            this.resolveOpen.set(false);
            this.toastr.warning(this.translate.instant(e.messageKey));
            this.load(true);
          } else if (e.target === 'notFound') {
            this.resolveOpen.set(false);
            this.status.set('notFound');
          } else {
            this.resolveError.set(this.translate.instant(e.messageKey));
          }
        },
      });
  }

  // ── Emergency end (the trips relay's action) ───────────────────────────────

  openEnd(): void {
    if (!this.showEnd()) return;
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.reasonError.set(null);
    this.endError.set(null);
    this.endOpen.set(true);
  }

  closeEnd(): void {
    if (this.ending()) return;
    this.endOpen.set(false);
    this.restoreFocus();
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
    const trip = this.trip();
    if (this.ending() || !trip) return;
    const reason = this.reasonText().trim();
    if (!reason || reason.length > this.reasonMax) {
      this.reasonError.set(this.translate.instant(reason ? 'd3.ride.trips.errors.reasonTooLong' : 'd3.ride.trips.errors.reasonRequired'));
      this.focus('#rsd-reason');
      return;
    }
    this.ending.set(true);
    this.endError.set(null);
    this.tripsApi
      .emergencyEnd(trip.trip.tripId || this.incident()!.tripId, reason)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.ending.set(false);
          this.endOpen.set(false);
          this.reasonText.set('');
          this.toastr.success(this.translate.instant('d3.ride.trips.end.done', { id: this.tripRef() }));
          this.load(true);
        },
        error: (err) => {
          this.ending.set(false);
          const e = parseRideTripsError(err);
          if (e.target === 'reason') {
            this.reasonError.set(this.translate.instant(e.messageKey));
            this.focus('#rsd-reason');
          } else if (e.target === 'transition' || e.target === 'notFound') {
            // The trip moved on (ended, or the captain left): show it as it is now.
            this.endOpen.set(false);
            this.toastr.warning(this.translate.instant(e.messageKey));
            this.load(true);
          } else {
            this.endError.set(this.translate.instant(e.messageKey));
          }
        },
      });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.resolveOpen()) this.closeResolve();
    else if (this.endOpen()) this.closeEnd();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  text(group: 'role' | 'status' | 'source' | 'outcome' | 'outcomeHint' | 'detail.actor' | 'detail.actorLabel', key: string | null): string {
    return rideSafetyText(this.translate, group, key);
  }

  tripText(group: 'payment', key: string | null): string {
    return rideTripText(this.translate, group, key);
  }

  tripStatus(key: string | null, text?: string | null): string {
    return key ? rideTripStatusLabel(this.translate, key, text) : '—';
  }

  tripTone(key: string | null): string {
    return rideTripStatusTone(key ?? '');
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  wait(fromUtc: string | null, toUtc: string | null): string {
    const to = Date.parse(toUtc ?? '');
    return rideSafetyWait(this.translate, fromUtc, Number.isNaN(to) ? this.now() : to);
  }

  alertError(code: string | null, stopped = false): string {
    return rideSafetyAlertError(this.translate, code, stopped);
  }

  initials(name: string | null | undefined): string {
    return rideSafetyInitials(name);
  }

  fare(h: number | null | undefined): string {
    return h === null || h === undefined ? '—' : (h / 100).toFixed(2);
  }

  /** "18 sec ago" / "4 min ago" for the captain's last point. */
  ago(utc: string | null): string {
    const t = Date.parse(utc ?? '');
    if (Number.isNaN(t)) return '';
    const s = Math.max(0, Math.round((this.now() - t) / 1000));
    if (s < 60) return this.translate.instant('d3.ride.trips.detail.ago.seconds', { n: s });
    const m = Math.round(s / 60);
    if (m < 60) return this.translate.instant('d3.ride.trips.detail.ago.minutes', { n: m });
    return this.time(utc).full;
  }

  /** An emergency reason key (vehicle_breakdown…) as "Reason: …"; any other note as sent. */
  private reasonLine(note: string | null): string | null {
    if (!note) return null;
    const id = `d3.ride.safety.driverReason.${note}`;
    return this.translate.instant(id) !== id
      ? this.translate.instant('d3.ride.safety.detail.eventReason', { reason: rideSafetyText(this.translate, 'driverReason', note) })
      : note;
  }

  /**
   * BUG-5286: the core writes the close note (free text) on "resolved", and the outcome lives on the
   * report. A note that is itself an outcome key (older data) still reads as the outcome.
   */
  private resolvedView(e: RideSafetyEvent, isLast: boolean): { detail: string | null; quote: string | null } {
    const note = e.note?.trim() || null;
    const noteIsOutcome = !!note && (RIDE_SAFETY_OUTCOMES as readonly string[]).includes(note);
    const outcome = noteIsOutcome ? note : isLast ? this.incident()?.outcome ?? null : null;
    return {
      detail: outcome ? this.translate.instant('d3.ride.safety.detail.eventOutcome', { outcome: this.text('outcome', outcome) }) : null,
      quote: noteIsOutcome ? null : note,
    };
  }

  private eventView(e: RideSafetyEvent, isLastResolved = false): EventView {
    const actorName = this.text('detail.actor', e.actor);
    const title = (key: string, params: Record<string, string> = {}) => {
      const id = `d3.ride.safety.detail.event.${key}`;
      const t = this.translate.instant(id, { actor: actorName, ...params });
      return t !== id ? t : e.kind.replace(/_/g, ' ');
    };
    // The sentence takes the actor in its lower-case form ("The rider added…"); the actor tag
    // beside it stands alone, so it takes the label form ("Rider", like "System").
    const base = { actor: e.actor ? this.text('detail.actorLabel', e.actor) : null, at: e.occurredAtUtc, quote: null as string | null, detail: null as string | null };
    switch (e.kind) {
      // TAS-4113: on an automatic report the phone sent it, whatever actor the core writes.
      case 'reported': return { ...base, title: title(this.incident()?.isAutomatic ? 'reported_auto' : 'reported'), icon: 'shield-exclamation', tone: 'red' };
      case 'pressed_again': return { ...base, title: title('pressed_again'), icon: 'repeat', tone: 'red' };
      case 'alert_sent': return { ...base, title: title('alert_sent'), icon: 'send', tone: 'plain' };
      case 'escalated': return { ...base, title: title('escalated'), icon: 'bell-ringing', tone: 'amber' };
      case 'alert_failed': return { ...base, title: title('alert_failed'), icon: 'alert-triangle', tone: 'amber', detail: e.note ? this.alertError(e.note) : null };
      case 'acknowledged': return { ...base, title: title('acknowledged'), icon: 'checks', tone: 'green', detail: e.note };
      case 'resolved': return { ...base, title: title('resolved'), icon: 'circle-check', tone: 'green', ...this.resolvedView(e, isLastResolved) };
      case 'information_added': return { ...base, title: title('information_added'), icon: 'message-2', tone: 'blue', quote: e.note };
      case 'trip_ended_by_driver': return {
        ...base, title: title('trip_ended_by_driver'), icon: 'player-stop', tone: 'red',
        detail: e.note ? this.translate.instant('d3.ride.safety.detail.eventReason', { reason: rideSafetyText(this.translate, 'driverReason', e.note) }) : null,
      };
      // BUG-5286: kinds the core records since TAS-4047 / TAS-4109 / BUG-4704.
      case 'crash_detected': return { ...base, title: title('crash_detected'), icon: 'car', tone: 'red', detail: this.reasonLine(e.note) };
      // TAS-4113: the captain can say he is safe too; the report stays open until the team closes it.
      case 'reporter_safe': return {
        ...base, title: title(e.actor === 'driver' ? 'reporter_safe_driver' : 'reporter_safe'), icon: 'shield-check', tone: 'green',
        detail: this.reasonLine(e.note) ?? (this.incident()?.statusKey !== 'resolved' ? this.translate.instant('d3.ride.safety.detail.stillOpen') : null),
      };
      // TAS-4113: note crash_detected = a new crash after someone took the report.
      case 'reopened': return {
        ...base, title: title('reopened'), icon: 'refresh', tone: 'red',
        detail: e.note === 'crash_detected' ? this.translate.instant('d3.ride.safety.detail.reopenedByCrash') : this.reasonLine(e.note),
      };
      case 'alerts_closed': return { ...base, title: title('alerts_closed'), icon: 'bell-off', tone: 'plain', detail: this.reasonLine(e.note) };
      default: return { ...base, title: title('unknown', { kind: e.kind }), icon: 'info-circle', tone: 'plain', detail: e.note };
    }
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing() || this.resolveOpen() || this.endOpen()) return;
    if (this.incident()?.statusKey === 'resolved' && !this.tripLive()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }

  private restoreFocus(): void {
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  private focus(selector: string): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus());
  }
}
