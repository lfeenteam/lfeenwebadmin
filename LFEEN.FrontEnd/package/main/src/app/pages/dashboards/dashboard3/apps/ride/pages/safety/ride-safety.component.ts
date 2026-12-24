import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import { RIDE_SAFETY_FILTERS, RIDE_SAFETY_RULES, RideSafetyFilter, RideSafetyIncident, RideSafetyPage } from '../../interfaces/ride-safety.model';
import { RIDE_SAFETY_LOCAL_DATA, RideSafetyApi, RideSafetyListMemory } from '../../services/ride-safety.service';
import { RideSosAlertService } from '../../services/ride-sos-alert.service';
import { parseRideSafetyError } from '../../utils/ride-safety-errors';
import { shortRef } from '../../utils/ride-safety-normalize';
import { riyadhToday } from '../../utils/ride-trips-normalize';
import { rideTripStatusLabel, rideTripTime } from '../trips/ride-trips-format';
import { rideSafetyInitials, rideSafetyText, rideSafetyWait, rideSafetyWindow } from './ride-safety-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** The list re-reads itself this often while visible (a new report also reloads it at once). */
const REFRESH_MS = 20_000;

/** ?status= and ?page= of the list; unknown values open the default. */
export function readSafetyState(p: Params): { status: RideSafetyFilter; page: number } {
  const status = RIDE_SAFETY_FILTERS.includes(p['status']) ? (p['status'] as RideSafetyFilter) : 'active';
  const page = Number(p['page']);
  return { status, page: Number.isInteger(page) && page > 1 ? page : 1 };
}

/**
 * TAS-3659: Lfeen Ride SOS reports (sidebar key ride-safety, route /d3/ride/sos). Open reports
 * first (the one waiting longest on top), then the rest newest first, as the relay orders them.
 * The counts (open / acknowledged / oldest open) cover every report whatever the tab. Each open
 * report shows how long it has waited against the 5-minute acknowledgement window. Admins with
 * RideSafety.Manage can acknowledge from the row. Reloads every 20 s and on each new report.
 */
@Component({
  selector: 'app-ride-safety',
  standalone: true,
  imports: [TranslateModule, AppPluralPipe, TablerIconsModule],
  templateUrl: './ride-safety.component.html',
  styleUrl: './ride-safety.component.scss',
})
export class RideSafetyComponent implements OnInit {
  private api = inject(RideSafetyApi);
  private alerts = inject(RideSosAlertService);
  private memory = inject(RideSafetyListMemory);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly localData = RIDE_SAFETY_LOCAL_DATA;
  readonly filters = RIDE_SAFETY_FILTERS;
  readonly windowMinutes = RIDE_SAFETY_RULES.unacknowledgedMinutes;

  readonly status = signal<PageStatus>('loading');
  readonly filter = signal<RideSafetyFilter>('active');
  readonly pageNumber = signal(1);
  readonly data = signal<RideSafetyPage | null>(null);
  readonly refreshing = signal(false);
  /** Ticks every second for the waiting clocks. */
  readonly now = signal(Date.now());
  /** Reports being acknowledged from their row. */
  readonly acking = signal<ReadonlySet<string>>(new Set());
  readonly today = signal(riyadhToday());

  readonly soundOn = this.alerts.soundOn;
  readonly canManage = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideSafety.Manage'));
  readonly counts = computed(() => this.data()?.counts ?? { open: 0, acknowledged: 0, oldestOpenReportedAtUtc: null });
  readonly items = computed(() => this.data()?.items ?? []);
  readonly oldestWait = computed(() => rideSafetyWait(this.translate, this.counts().oldestOpenReportedAtUtc, this.now()));
  readonly oldestWindow = computed(() => rideSafetyWindow(this.counts().oldestOpenReportedAtUtc, this.now()));
  /** The oldest open report on this page (the strip's "Open" button), when the page shows it. */
  readonly oldestOpen = computed(() => this.items().find((i) => i.statusKey === 'open') ?? null);

  private loadSub: Subscription | null = null;
  private seenReports = this.alerts.reports();

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 1000);
    const refresh = setInterval(() => this.autoRefresh(), REFRESH_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(tick);
      clearInterval(refresh);
    });

    // A new SOS (notifications hub) reloads the list at once.
    effect(() => {
      const n = this.alerts.reports();
      untracked(() => {
        if (n === this.seenReports) return;
        this.seenReports = n;
        if (this.status() === 'ready') this.load(true);
      });
    });
  }

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const s = readSafetyState(p);
      this.memory.params.set(p);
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
      .list({ status: this.filter(), pageNumber: this.pageNumber(), pageSize: RIDE_SAFETY_RULES.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.data.set(page);
          this.status.set('ready');
          this.today.set(riyadhToday());
          // The page emptied (e.g. the last report on it was closed): step back.
          if (!page.items.length && this.pageNumber() > 1) this.goPage(this.pageNumber() - 1);
        },
        error: (err) => {
          this.refreshing.set(false);
          // A failed background refresh keeps the list on screen.
          if (silent && this.status() === 'ready') return;
          const e = parseRideSafetyError(err);
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  setFilter(f: RideSafetyFilter): void {
    if (f === this.filter()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { status: f === 'active' ? null : f, page: null }, queryParamsHandling: 'merge' });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  open(i: RideSafetyIncident): void {
    this.router.navigate([i.incidentId], { relativeTo: this.route });
  }

  onRowKey(event: KeyboardEvent, i: RideSafetyIncident): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(i);
    }
  }

  toggleSound(): void {
    this.alerts.setSound(!this.soundOn());
  }

  /** Acknowledges from the row (stops the repeated alerts) without opening the report. */
  acknowledge(i: RideSafetyIncident, event: Event): void {
    event.stopPropagation();
    if (!this.canManage() || this.acking().has(i.incidentId)) return;
    this.setAcking(i.incidentId, true);
    this.api
      .acknowledge(i.incidentId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.setAcking(i.incidentId, false);
          this.toastr.success(this.translate.instant('d3.ride.safety.acked', { id: this.ref(i.incidentId) }));
          this.load(true);
        },
        error: (err) => {
          this.setAcking(i.incidentId, false);
          const e = parseRideSafetyError(err);
          this.toastr.error(this.translate.instant(e.messageKey));
          // Someone else closed it, or it's gone: show the list as it is now.
          if (e.target === 'resolved' || e.target === 'notFound') this.load(true);
        },
      });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  ref(id: string): string {
    return shortRef(id);
  }

  text(group: 'role' | 'status' | 'source' | 'outcome', key: string | null): string {
    return rideSafetyText(this.translate, group, key);
  }

  tripStatus(key: string | null): string {
    return key ? rideTripStatusLabel(this.translate, key) : '—';
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  wait(fromUtc: string | null, toUtc?: string | null): string {
    const to = toUtc ? Date.parse(toUtc) : this.now();
    return rideSafetyWait(this.translate, fromUtc, Number.isNaN(to) ? this.now() : to);
  }

  window(fromUtc: string | null): { pct: number; over: boolean } {
    return rideSafetyWindow(fromUtc, this.now());
  }

  initials(name: string): string {
    return rideSafetyInitials(name);
  }

  private setAcking(id: string, on: boolean): void {
    const next = new Set(this.acking());
    if (on) next.add(id);
    else next.delete(id);
    this.acking.set(next);
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }
}
