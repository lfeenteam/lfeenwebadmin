import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../../services/login/login.service';
import {
  RIDE_CHAT_REPORT_FILTERS, RIDE_CHAT_RULES, RideChatReport, RideChatReportFilter, RideChatReportsPage,
} from '../../../interfaces/ride-trip-chat.model';
import { RideTripChatApi, RideTripChatReportsMemory } from '../../../services/ride-trip-chat.service';
import { parseRideTripChatError } from '../../../utils/ride-trip-chat-errors';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { rideSafetyWait } from '../../safety/ride-safety-format';
import { rideTripTime } from '../ride-trips-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** The list re-reads itself this often while visible and no report is open. */
const REFRESH_MS = 30_000;

/** ?status= and ?page= of the reports tab; unknown values open the default (open, page 1). */
export function readReportsState(p: Params): { status: RideChatReportFilter; page: number } {
  const status = RIDE_CHAT_REPORT_FILTERS.includes(p['status']) ? (p['status'] as RideChatReportFilter) : 'open';
  const page = Number(p['page']);
  return { status, page: Number.isInteger(page) && page > 1 ? page : 1 };
}

/**
 * TAS-3664: the "Reports" tab of Lfeen Ride trips (route trips/reports): the reports riders and
 * captains made on trip-chat messages. Open reports first, the oldest on top (as the relay orders
 * them); reviewed ones newest first. A row opens the report in a side panel: the message, the
 * reporter's note and, for RideTrips.Manage, "Reviewed" with an optional note. "Open the chat"
 * goes to the trip with its chat open. Kept in the URL (?status, ?page).
 */
@Component({
  selector: 'app-ride-trip-chat-reports',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule],
  templateUrl: './ride-trip-chat-reports.component.html',
  styleUrl: './ride-trip-chat-reports.component.scss',
})
export class RideTripChatReportsComponent implements OnInit {
  private api = inject(RideTripChatApi);
  private memory = inject(RideTripChatReportsMemory);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly filters = RIDE_CHAT_REPORT_FILTERS;
  readonly noteMax = RIDE_CHAT_RULES.noteMax;

  readonly status = signal<PageStatus>('loading');
  readonly filter = signal<RideChatReportFilter>('open');
  readonly pageNumber = signal(1);
  readonly data = signal<RideChatReportsPage | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());
  /** The oldest open report's time, kept from the last first page of "open" (the relay orders it first). */
  readonly oldestOpenAt = signal<string | null>(null);

  // The report side panel
  readonly selected = signal<RideChatReport | null>(null);
  readonly noteText = signal('');
  readonly noteError = signal<string | null>(null);
  readonly panelError = signal<string | null>(null);
  readonly busy = signal(false);

  // The permission decides, on local data too (so "view only" can be tried locally).
  readonly canManage = computed(() => hasPermission(this.login.permissions(), 'RideTrips.Manage'));
  readonly counts = computed(() => this.data()?.counts ?? { open: 0, reviewed: 0 });
  readonly items = computed(() => this.data()?.items ?? []);
  readonly oldestWait = computed(() => (this.counts().open > 0 ? rideSafetyWait(this.translate, this.oldestOpenAt(), this.now()) : ''));

  private loadSub: Subscription | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 30_000);
    const refresh = setInterval(() => this.autoRefresh(), REFRESH_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(clock);
      clearInterval(refresh);
    });
  }

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const s = readReportsState(p);
      this.memory.params.set(p);
      this.filter.set(s.status);
      this.pageNumber.set(s.page);
      this.load();
    });
    // Reason texts come in the request's language: ask again, quietly, when the language changes.
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.status() === 'ready') this.load(true);
    });
  }

  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .reports({ status: this.filter(), page: this.pageNumber(), pageSize: RIDE_CHAT_RULES.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.data.set(page);
          this.status.set('ready');
          this.now.set(Date.now());
          this.today.set(riyadhToday());
          if (this.filter() === 'open' && page.page === 1) this.oldestOpenAt.set(page.items[0]?.reportedAtUtc ?? null);
          if (!page.counts.open) this.oldestOpenAt.set(null);
          // The page emptied (e.g. its last report was reviewed): step back.
          if (!page.items.length && this.pageNumber() > 1) this.goPage(this.pageNumber() - 1);
        },
        error: (err) => {
          this.refreshing.set(false);
          // A failed background refresh keeps the list on screen.
          if (silent && this.status() === 'ready') return;
          // (An unknown filter can't reach the relay: readReportsState keeps only known ones.)
          const e = parseRideTripChatError(err);
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  setFilter(f: RideChatReportFilter): void {
    if (f === this.filter()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { status: f === 'open' ? null : f, page: null }, queryParamsHandling: 'merge' });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  /** The trips tabs (all / running / ended) live on the trips list. */
  goTrips(status: 'all' | 'live' | 'ended'): void {
    this.router.navigate(['..'], { relativeTo: this.route, queryParams: status === 'all' ? {} : { status } });
  }

  // ── The report panel ────────────────────────────────────────────────────────

  open(r: RideChatReport): void {
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.selected.set(r);
    this.noteText.set('');
    this.noteError.set(null);
    this.panelError.set(null);
  }

  onRowKey(event: KeyboardEvent, r: RideChatReport): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(r);
    }
  }

  closePanel(): void {
    if (this.busy()) return;
    this.selected.set(null);
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  onNoteInput(value: string): void {
    this.noteText.set(value);
    if (this.noteError()) this.noteError.set(null);
  }

  /** The trip, with its chat open; "Back" there returns to this tab. */
  openChat(r: RideChatReport): void {
    this.selected.set(null);
    this.router.navigate(['..', r.tripId], { relativeTo: this.route, queryParams: { chat: 1, from: 'reports' } });
  }

  review(): void {
    const r = this.selected();
    if (!r || this.busy() || !this.canManage() || r.statusKey !== 'open') return;
    const note = this.noteText().trim();
    if (note.length > this.noteMax) {
      this.noteError.set(this.translate.instant('d3.ride.trips.chat.errors.noteTooLong'));
      this.focusNote();
      return;
    }
    this.busy.set(true);
    this.panelError.set(null);
    this.api
      .review(r.reportId, note)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.toastr.success(this.translate.instant('d3.ride.trips.reports.panel.done', { id: this.ref(r.tripId) }));
          this.closePanel();
          this.load(true);
        },
        error: (err) => {
          this.busy.set(false);
          const e = parseRideTripChatError(err);
          if (e.target === 'note') {
            this.noteError.set(this.translate.instant(e.messageKey));
            this.focusNote();
          } else if (e.target === 'notFound') {
            // Gone meanwhile: show the list as it is now.
            this.toastr.warning(this.translate.instant(e.messageKey));
            this.closePanel();
            this.load(true);
          } else {
            this.panelError.set(this.translate.instant(e.messageKey));
          }
        },
      });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.selected()) this.closePanel();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  ref(id: string): string {
    return shortRef(id);
  }

  /** A status tab's count (counted over every report, whatever the open tab). */
  countOf(f: RideChatReportFilter): number {
    const c = this.counts();
    return f === 'open' ? c.open : f === 'reviewed' ? c.reviewed : c.open + c.reviewed;
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  role(key: string): string {
    return this.translate.instant(`d3.ride.trips.chat.roles.${key === 'driver' ? 'driver' : 'rider'}`);
  }

  /** The relay's own words for the reason, else ours, else the key. */
  reason(r: RideChatReport): string {
    if (r.reasonText) return r.reasonText;
    const k = `d3.ride.trips.chat.reasons.${r.reasonKey}`;
    const t = this.translate.instant(k);
    return t && t !== k ? t : r.reasonKey;
  }

  /** The reported message in a line: its text, its quick reply, or "Photo". */
  messageLine(r: RideChatReport): string {
    if (r.messageText) return r.messageText;
    if (r.messageKind === 'photo') return this.translate.instant('d3.ride.trips.chat.photo');
    return r.messageQuickReplyKey ?? '—';
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing() || this.selected()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }

  private focusNote(): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('#rr-note')?.focus());
  }
}
