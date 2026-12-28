import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';
import { LoginService } from '../../../../../services/login/login.service';
import { RIDE_SUPPORT_RULES, RideSupportDetail } from '../../../interfaces/ride-support.model';
import { RIDE_SUPPORT_LOCAL_DATA, RideSupportApi, RideSupportListMemory } from '../../../services/ride-support.service';
import { parseRideSupportError, rideSupportErrorText } from '../../../utils/ride-support-errors';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { RideTripChatComponent } from '../../trips/chat/ride-trip-chat.component';
import { RideTripMapComponent } from '../../trips/detail/ride-trip-map.component';
import { rideTripStatusLabel, rideTripStatusTone, rideTripText, rideTripTime } from '../../trips/ride-trips-format';
import { rideSafetyInitials } from '../../safety/ride-safety-format';
import { RideSupportTextGroup, rideSupportAge, rideSupportHasAnswer, rideSupportText } from '../ride-support-format';
import { RideSupportThreadComponent } from './ride-support-thread.component';

type PageStatus = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'unavailable' | 'error';

/**
 * TAS-3673: one lost item or complaint (support/:caseId): what was reported and by whom, the
 * captain's answer (a rider's lost item), who took it and how it was closed, and the trip with its
 * map. "Chat" opens the trip's chat (allowed to the admin while the trip has a case). Admins with
 * RideSupport.Manage take it (canTake) and close it (canResolve) with an outcome from `outcomes` and
 * a required internal note (≤ 1000). A refusal shows the API's own message.
 *
 * TAS-3818: the case's own conversation with its reporter (RideSupportThreadComponent) sits under
 * the report; "Trip chat" still opens the rider ↔ captain chat. A reply (or a case found closed
 * while replying) reads the case again, so "waiting for your reply" clears.
 */
@Component({
  selector: 'app-ride-support-detail',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule, RideTripMapComponent, RideRiyalComponent, RideTripChatComponent, RideSupportThreadComponent],
  templateUrl: './ride-support-detail.component.html',
  // The SOS report page's look (header, cards, close dialog) is reused as it is.
  styleUrls: ['../../safety/detail/ride-safety-detail.component.scss', './ride-support-detail.component.scss'],
})
export class RideSupportDetailComponent implements OnInit {
  private api = inject(RideSupportApi);
  private memory = inject(RideSupportListMemory);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private core = inject(CoreService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_SUPPORT_LOCAL_DATA;
  /** The page language; read by the computed texts so they follow a switch from the header. */
  readonly lang = signal(this.core.getLanguage());
  readonly noteMax = RIDE_SUPPORT_RULES.noteMax;

  readonly caseId = signal('');
  readonly status = signal<PageStatus>('loading');
  readonly detail = signal<RideSupportDetail | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  readonly taking = signal(false);

  readonly resolveOpen = signal(false);
  readonly outcome = signal<string | null>(null);
  readonly note = signal('');
  readonly outcomeError = signal<string | null>(null);
  readonly noteError = signal<string | null>(null);
  readonly resolveError = signal<string | null>(null);
  readonly resolving = signal(false);

  readonly chatOpen = signal(false);

  readonly canManage = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideSupport.Manage'));
  readonly supportCase = computed(() => this.detail()?.supportCase ?? null);
  readonly trip = computed(() => this.detail()?.trip ?? null);
  readonly showTake = computed(() => !!this.detail()?.canTake && this.canManage());
  readonly showResolve = computed(() => !!this.detail()?.canResolve && this.canManage());
  /** The case can still be acted on, but this admin may only view it. */
  readonly viewOnly = computed(() => !this.canManage() && (!!this.detail()?.canTake || !!this.detail()?.canResolve));
  readonly ref = computed(() => shortRef(this.caseId()));
  readonly tripId = computed(() => this.trip()?.trip.tripId || this.supportCase()?.tripId || '');
  readonly tripRef = computed(() => shortRef(this.tripId()));
  readonly hasAnswer = computed(() => {
    const c = this.supportCase();
    return !!c && rideSupportHasAnswer(c.kind, c.reporterRole);
  });
  readonly category = computed(() => {
    this.lang();
    const c = this.supportCase();
    return c?.categoryText || (c?.categoryKey ? this.text('category', c.categoryKey) : null);
  });

  /** driverId → name for the chat's tabs: the trip's captain and the captains it was offered to. */
  readonly captains = computed<Record<string, string>>(() => {
    const t = this.trip();
    const out: Record<string, string> = {};
    for (const o of t?.offers ?? []) if (o.driver?.driverId && o.driver.name) out[o.driver.driverId] = o.driver.name;
    if (t?.driver?.driverId && t.driver.name) out[t.driver.driverId] = t.driver.name;
    return out;
  });

  readonly vehicleText = computed(() => {
    const v = this.trip()?.trip.vehicle;
    if (!v) return '';
    return [[v.make, v.model].filter(Boolean).join(' '), v.color].filter(Boolean).join(' · ');
  });

  private loadSub: Subscription | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(tick));
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(map((p) => p.get('caseId') ?? ''), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        this.caseId.set(id);
        this.detail.set(null);
        this.chatOpen.set(false);
        this.load();
      });

    // A language switch from the header: the server's words (category, status, outcome, the trip's
    // status) come in the request's language, so the case is read again without blanking the page.
    // An open close dialog keeps its choices; the case reloads under it.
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
      .get(this.caseId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.refreshing.set(false);
          this.detail.set(d);
          this.status.set('ready');
          this.now.set(Date.now());
          this.today.set(riyadhToday());
        },
        error: (err) => {
          this.refreshing.set(false);
          if (silent && this.status() === 'ready') return;
          const e = parseRideSupportError(err);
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
    const id = this.tripId();
    if (id) this.router.navigate(['../../trips', id], { relativeTo: this.route });
  }

  // ── Chat (the trips page's panel) ───────────────────────────────────────────

  openChat(): void {
    if (this.tripId()) this.chatOpen.set(true);
  }

  closeChat(): void {
    this.chatOpen.set(false);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('.rspd-chat-btn')?.focus());
  }

  // ── Take ────────────────────────────────────────────────────────────────────

  take(): void {
    if (!this.showTake() || this.taking()) return;
    this.taking.set(true);
    this.api
      .take(this.caseId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.taking.set(false);
          this.toastr.success(this.translate.instant('d3.ride.support.detail.taken', { id: this.ref() }));
          this.load(true);
        },
        error: (err) => {
          this.taking.set(false);
          const e = parseRideSupportError(err);
          if (e.target === 'notFound') {
            this.status.set('notFound');
            return;
          }
          this.toastr.error(rideSupportErrorText(this.translate, e));
          // Someone else moved it meanwhile: show it as it is now.
          if (e.target === 'closed' || e.status === 409) this.load(true);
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
    this.outcomeError.set(outcome ? null : this.translate.instant('d3.ride.support.errors.outcomeRequired'));
    this.noteError.set(
      !note ? this.translate.instant('d3.ride.support.errors.noteRequired')
      : note.length > this.noteMax ? this.translate.instant('d3.ride.support.errors.noteTooLong')
      : null
    );
    if (!outcome || this.noteError()) {
      this.focus(!outcome ? '.rsd-outcome input' : '#rspd-note');
      return;
    }
    this.resolving.set(true);
    this.resolveError.set(null);
    this.api
      .resolve(this.caseId(), outcome, note)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.resolving.set(false);
          this.resolveOpen.set(false);
          this.outcome.set(null);
          this.note.set('');
          this.toastr.success(this.translate.instant('d3.ride.support.detail.resolve.done', { id: this.ref() }));
          this.load(true);
        },
        error: (err) => {
          this.resolving.set(false);
          const e = parseRideSupportError(err);
          const message = rideSupportErrorText(this.translate, e);
          if (e.target === 'outcome') {
            this.outcomeError.set(message);
          } else if (e.target === 'note') {
            this.noteError.set(message);
            this.focus('#rspd-note');
          } else if (e.target === 'closed') {
            // Closed meanwhile (or with another outcome): say so and show it as it is now.
            this.resolveOpen.set(false);
            this.toastr.warning(message);
            this.load(true);
          } else if (e.target === 'notFound') {
            this.resolveOpen.set(false);
            this.status.set('notFound');
          } else {
            this.resolveError.set(message);
          }
        },
      });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.resolveOpen()) this.closeResolve();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  text(group: RideSupportTextGroup, key: string | null): string {
    return rideSupportText(this.translate, group, key);
  }

  outcomeLabel(key: string | null, serverText?: string | null): string {
    return serverText || this.text('outcome', key);
  }

  outcomeHint(key: string): string {
    const id = `d3.ride.support.outcomeHint.${key}`;
    const t = this.translate.instant(id);
    return t !== id ? t : '';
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

  private restoreFocus(): void {
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  private focus(selector: string): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus());
  }
}
