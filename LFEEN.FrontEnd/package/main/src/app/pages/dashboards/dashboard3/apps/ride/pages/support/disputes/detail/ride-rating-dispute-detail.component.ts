import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';
import { LoginService } from '../../../../../../services/login/login.service';
import { RIDE_RATING_DISPUTE_RULES, RideRatingDecision, RideRatingDisputeDetail } from '../../../../interfaces/ride-rating-disputes.model';
import { RideTripRating } from '../../../../interfaces/ride-trips.model';
import { RIDE_RATING_DISPUTES_LOCAL_DATA, RideRatingDisputesApi } from '../../../../services/ride-rating-disputes.service';
import { RideSupportListMemory } from '../../../../services/ride-support.service';
import { parseRideRatingDisputeError, rideRatingDisputeErrorText } from '../../../../utils/ride-rating-disputes-errors';
import { shortRef } from '../../../../utils/ride-safety-normalize';
import { riyadhToday } from '../../../../utils/ride-trips-normalize';
import { RideRiyalComponent } from '../../../../components/ride-riyal.component';
import { RideTripMapComponent } from '../../../trips/detail/ride-trip-map.component';
import { rideTripStatusLabel, rideTripStatusTone, rideTripText, rideTripTime } from '../../../trips/ride-trips-format';
import { rideSafetyInitials } from '../../../safety/ride-safety-format';
import { rideSupportAge } from '../../ride-support-format';
import {
  RideRatingDisputeTextGroup, rideRatingDisputeText, rideRatingExclusionHint, rideRatingExclusionText, rideRatingTone,
} from '../ride-rating-disputes-format';

type PageStatus = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'unavailable' | 'error';

/**
 * TAS-3679: one rating dispute (support/disputes/:disputeId): the rider's real rating (stars, tags,
 * comment; the captain never sees them) and whether it already doesn't count, the captain's reason
 * and note, and the trip. An admin with RideSupport.Manage decides while `canDecide`: accept (only
 * when `canAccept`, i.e. the trip has a rating; the rating stops counting) or refuse, with a required
 * internal note (≤ 1000) that never reaches the captain. A refusal shows the API's own message.
 */
@Component({
  selector: 'app-ride-rating-dispute-detail',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideTripMapComponent, RideRiyalComponent],
  templateUrl: './ride-rating-dispute-detail.component.html',
  // The SOS report page's look (header, cards, outcome choices) is reused as it is.
  styleUrls: ['../../../safety/detail/ride-safety-detail.component.scss', './ride-rating-dispute-detail.component.scss'],
})
export class RideRatingDisputeDetailComponent implements OnInit {
  private api = inject(RideRatingDisputesApi);
  private memory = inject(RideSupportListMemory);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private core = inject(CoreService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_RATING_DISPUTES_LOCAL_DATA;
  /** The page language; read by the computed texts so they follow a switch from the header. */
  readonly lang = signal(this.core.getLanguage());
  readonly noteMax = RIDE_RATING_DISPUTE_RULES.noteMax;
  readonly stars = [1, 2, 3, 4, 5];

  readonly disputeId = signal('');
  readonly status = signal<PageStatus>('loading');
  readonly detail = signal<RideRatingDisputeDetail | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  readonly decision = signal<RideRatingDecision | null>(null);
  readonly note = signal('');
  readonly decisionError = signal<string | null>(null);
  readonly noteError = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  readonly deciding = signal(false);

  readonly canManage = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideSupport.Manage'));
  readonly dispute = computed(() => this.detail()?.dispute ?? null);
  readonly trip = computed(() => this.detail()?.trip ?? null);
  /**
   * TAS-3904: the dispute is still open. Read from its status, not `canDecide`: since BUG-4889
   * `canDecide` means "a decision is possible now", false while the rider can still rate.
   */
  readonly isOpen = computed(() => this.dispute()?.statusKey === 'open');
  readonly showDecide = computed(() => this.isOpen() && !!this.detail()?.canDecide && this.canManage());
  /** TAS-3904: open, but neither accepting nor refusing is possible yet (awaiting the rider's rating). */
  readonly noDecisionYet = computed(() => this.isOpen() && !this.detail()?.canDecide);
  /** The dispute is still open, but this admin may only view it. */
  readonly viewOnly = computed(() => this.isOpen() && !this.canManage());
  /** TAS-3904: the first moment refusing is allowed, in Riyadh time ('' when the relay sends none). */
  readonly refusableFrom = computed(() => {
    this.lang();
    this.today();
    const utc = this.dispute()?.refusableFromUtc ?? null;
    return utc ? this.time(utc).full : '';
  });
  readonly ref = computed(() => shortRef(this.disputeId()));
  readonly tripId = computed(() => this.trip()?.trip.tripId || this.dispute()?.tripId || '');
  readonly tripRef = computed(() => shortRef(this.tripId()));

  /** The rider's rating as the trip carries it (tags, comment); null when not rated or skipped. */
  readonly rating = computed<RideTripRating | null>(() => {
    const r = this.trip()?.rating;
    return r && !r.skippedAtUtc && r.stars > 0 ? r : null;
  });
  /** The stars: the trip's rating, else the dispute's own `ratingStars`. */
  readonly ratingStars = computed(() => this.rating()?.stars ?? this.dispute()?.ratingStars ?? null);
  readonly exclusionKey = computed(() => this.rating()?.exclusionKey ?? this.dispute()?.ratingExclusionKey ?? null);
  readonly exclusionLabel = computed(() => {
    this.lang();
    return rideRatingExclusionText(this.translate, this.exclusionKey());
  });
  readonly exclusionHint = computed(() => {
    this.lang();
    return rideRatingExclusionHint(this.translate, this.exclusionKey());
  });
  /** Already left out for another reason: accepting won't move the captain's average. */
  readonly alreadyExcluded = computed(() => this.isOpen() && !!this.exclusionKey() && this.exclusionKey() !== 'dispute');

  readonly vehicleText = computed(() => {
    const v = this.trip()?.trip.vehicle;
    if (!v) return '';
    return [[v.make, v.model].filter(Boolean).join(' '), v.color].filter(Boolean).join(' · ');
  });

  private loadSub: Subscription | null = null;
  /** TAS-3904: the refusableFromUtc already re-read for once it passed (one reload per moment). */
  private reloadedFor: string | null = null;

  constructor() {
    const tick = setInterval(() => {
      this.now.set(Date.now());
      this.reloadWhenRefusable();
    }, 30_000);
    this.destroyRef.onDestroy(() => clearInterval(tick));
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(map((p) => p.get('disputeId') ?? ''), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        this.disputeId.set(id);
        this.detail.set(null);
        this.resetDecision();
        this.load();
      });

    // A language switch from the header: the server's words come in the request's language, so the
    // dispute is read again without blanking the page. A decision being written keeps its choices.
    languageSwitches(this.translate, this.core.getLanguage())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((lang) => {
        this.lang.set(lang);
        this.load(this.status() === 'ready');
      });
  }

  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .get(this.disputeId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.refreshing.set(false);
          this.detail.set(d);
          this.status.set('ready');
          this.now.set(Date.now());
          this.today.set(riyadhToday());
          // Accepting became impossible (e.g. the rating vanished): drop that choice.
          if (this.decision() === 'accept' && !d.canAccept) this.decision.set(null);
          // TAS-3904: refusing isn't possible (yet): drop that choice too.
          if (this.decision() === 'refuse' && !d.canRefuse) this.decision.set(null);
        },
        error: (err) => {
          this.refreshing.set(false);
          if (silent && this.status() === 'ready') return;
          const e = parseRideRatingDisputeError(err);
          this.status.set(
            e.target === 'notFound' ? 'notFound'
            : e.target === 'forbidden' ? 'forbidden'
            : e.target === 'unavailable' ? 'unavailable'
            : 'error'
          );
        },
      });
  }

  /** Back to the tab, with its filters and page as they were. */
  back(): void {
    this.router.navigate(['../..'], { relativeTo: this.route, queryParams: { tab: 'disputes', ...this.memory.params() } });
  }

  /** The trip's own page (/d3/ride/trips/:tripId). */
  openTrip(): void {
    const id = this.tripId();
    if (id) this.router.navigate(['../../../trips', id], { relativeTo: this.route });
  }

  // ── Decide ──────────────────────────────────────────────────────────────────

  pick(d: RideRatingDecision): void {
    if (d === 'accept' && !this.detail()?.canAccept) return;
    if (d === 'refuse' && !this.detail()?.canRefuse) return;
    this.decision.set(d);
    this.decisionError.set(null);
    this.formError.set(null);
  }

  onNoteInput(value: string): void {
    this.note.set(value);
    if (this.noteError()) this.noteError.set(null);
  }

  submit(): void {
    if (this.deciding() || !this.showDecide()) return;
    const decision = this.decision();
    const note = this.note().trim();
    this.formError.set(null);
    this.decisionError.set(decision ? null : this.translate.instant('d3.ride.support.disputes.errors.decisionRequired'));
    this.noteError.set(
      !note ? this.translate.instant('d3.ride.support.disputes.errors.noteRequired')
      : note.length > this.noteMax ? this.translate.instant('d3.ride.support.disputes.errors.noteTooLong')
      : null
    );
    if (!decision || this.noteError()) {
      this.focus(!decision ? '.rrdd-choice input:not(:disabled)' : '#rrdd-note');
      return;
    }
    this.deciding.set(true);
    this.api
      .decide(this.disputeId(), decision, note)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.deciding.set(false);
          this.resetDecision();
          this.toastr.success(this.translate.instant(`d3.ride.support.disputes.detail.done.${decision}`, { id: this.ref() }));
          this.load(true);
        },
        error: (err) => {
          this.deciding.set(false);
          const e = parseRideRatingDisputeError(err);
          const message = rideRatingDisputeErrorText(this.translate, e);
          if (e.target === 'note') {
            this.noteError.set(message);
            this.focus('#rrdd-note');
          } else if (e.target === 'nothingToExclude' || e.target === 'tooEarly') {
            // TAS-3904: no rating to leave out yet, or refusing before the rider's rating window
            // ends. Never steer to refusing (the rider may still rate): show the server's words and
            // the dispute as it is now. The note stays for the next try.
            this.decision.set(null);
            this.toastr.warning(message);
            this.load(true);
          } else if (e.target === 'decided') {
            // Someone decided meanwhile (or an unknown 409): say so and show it as it is now. The
            // note stays (TAS-3904): if the dispute is still open, the admin needn't retype it.
            this.decision.set(null);
            this.decisionError.set(null);
            this.noteError.set(null);
            this.formError.set(null);
            this.toastr.warning(message);
            this.load(true);
          } else if (e.target === 'notFound') {
            this.status.set('notFound');
          } else {
            this.formError.set(message);
          }
        },
      });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  text(group: RideRatingDisputeTextGroup, key: string | null): string {
    return rideRatingDisputeText(this.translate, group, key);
  }

  reason(): string {
    const d = this.dispute();
    return d?.reasonText || this.text('reason', d?.reasonKey ?? null);
  }

  tone(stars: number | null): string {
    return rideRatingTone(stars);
  }

  tag(key: string): string {
    return rideTripText(this.translate, 'tag', key);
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

  /** "Today 10:12" / "23/12 10:12": the day (when not today) and the time. */
  when(utc: string | null): string {
    const t = this.time(utc);
    return [t.day, t.time].filter(Boolean).join(' ') || '—';
  }

  age(utc: string | null): string {
    return rideSupportAge(this.translate, utc, this.now());
  }

  initials(name: string | null | undefined): string {
    return rideSafetyInitials(name);
  }

  fare(h: number | null | undefined): string {
    return h === null || h === undefined ? '—' : (h / 100).toFixed(2);
  }

  /**
   * TAS-3904: refusing was off until refusableFromUtc; once that moment passes with the page open,
   * read the dispute again (once) so the server's canRefuse turns it on.
   */
  private reloadWhenRefusable(): void {
    const d = this.detail();
    const from = d?.dispute.refusableFromUtc ?? null;
    if (!d || !from || d.canRefuse || !this.isOpen() || this.reloadedFor === from) return;
    if (this.status() !== 'ready' || this.refreshing() || this.deciding()) return;
    const at = Date.parse(from);
    if (!Number.isFinite(at) || Date.now() < at) return;
    this.reloadedFor = from;
    this.load(true);
  }

  private resetDecision(): void {
    this.decision.set(null);
    this.note.set('');
    this.decisionError.set(null);
    this.noteError.set(null);
    this.formError.set(null);
  }

  private focus(selector: string): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus());
  }
}
