import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';
import { isForbiddenError } from 'src/app/pages/dashboards/dashboard3/utils/transport-error.util';
import { ComplaintService } from '../../../../pages-d3/complaint-management/services/complaint.service';
import {
  ComplaintStatus, Ticket, TicketListResponse, TicketQueryParams,
} from '../../../../pages-d3/complaint-management/interfaces/complaint.model';
import { riyadhToday } from '../../utils/ride-trips-normalize';
import { rideTripTime } from '../trips/ride-trips-format';
import { rideSafetyInitials } from '../safety/ride-safety-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** The list's tabs: open work (default), finished (Resolved / Closed), or every ticket. */
export type RideTicketsView = 'open' | 'resolved' | 'all';
export const RIDE_TICKETS_VIEWS: readonly RideTicketsView[] = ['open', 'resolved', 'all'];

export const RIDE_TICKETS_PAGE_SIZE = 20;

/** ?view=, ?q= and ?page= of the list; unknown values open the defaults. */
export function readRideTicketsState(p: Params): { view: RideTicketsView; search: string; page: number } {
  const view = RIDE_TICKETS_VIEWS.includes(p['view']) ? (p['view'] as RideTicketsView) : 'open';
  const search = typeof p['q'] === 'string' ? p['q'].trim() : '';
  const page = Number(p['page']);
  return { view, search, page: Number.isInteger(page) && page > 1 ? page : 1 };
}

/**
 * The GET api/tickets query for this page. `source=DriverApp` is always sent, so only Lfeen Ride
 * captains' tickets come back — never a host's or a worker's (TAS-3545).
 */
export function rideTicketsQuery(s: { view: RideTicketsView; search: string; page: number }): TicketQueryParams {
  return {
    source: 'DriverApp',
    isOpen: s.view === 'open' ? true : s.view === 'resolved' ? false : undefined,
    search: s.search || undefined,
    page: s.page,
    pageSize: RIDE_TICKETS_PAGE_SIZE,
  };
}

/** The badge colour of a ticket status, in the Ride list palette. */
export function rideTicketTone(status: ComplaintStatus): 'is-open' | 'is-acknowledged' | 'is-resolved' {
  if (status === 'resolved' || status === 'closed') return 'is-resolved';
  if (status === 'in_progress' || status === 'replied') return 'is-acknowledged';
  return 'is-open';
}

/**
 * TAS-3545: «دعم لفين رايد» — the support tickets Lfeen Ride captains open from the driver app
 * (route /d3/ride/tickets). Reads GET api/tickets with source=DriverApp (MerchantTickets.View on
 * the server); a row opens the ticket's page under this route, the same page the complaints
 * screen uses, so reply / status / priority / assignment work exactly as for any ticket.
 */
@Component({
  selector: 'app-ride-tickets',
  standalone: true,
  imports: [FormsModule, TranslateModule, TablerIconsModule],
  templateUrl: './ride-tickets.component.html',
  // The SOS list's look (cards, tabs, table) is reused as it is; this page only adds its own bits.
  styleUrls: ['../safety/ride-safety.component.scss', './ride-tickets.component.scss'],
})
export class RideTicketsComponent implements OnInit {
  private service = inject(ComplaintService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private core = inject(CoreService);
  private destroyRef = inject(DestroyRef);

  readonly views = RIDE_TICKETS_VIEWS;
  readonly lang = signal(this.core.getLanguage());
  readonly status = signal<PageStatus>('loading');
  readonly view = signal<RideTicketsView>('open');
  readonly search = signal('');
  readonly pageNumber = signal(1);
  readonly data = signal<TicketListResponse | null>(null);
  readonly refreshing = signal(false);
  readonly today = signal(riyadhToday());

  /** The search box's text; sent on Enter / the button, not on every key. */
  searchText = '';

  readonly items = computed(() => this.data()?.data ?? []);
  readonly total = computed(() => this.data()?.totalCount ?? 0);
  readonly totalPages = computed(() => Math.max(1, this.data()?.totalPages ?? 1));

  private loadSub: Subscription | null = null;

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const s = readRideTicketsState(p);
      this.view.set(s.view);
      this.search.set(s.search);
      this.searchText = s.search;
      this.pageNumber.set(s.page);
      this.load();
    });

    // The server writes the department / priority names in the request's language.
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
    this.loadSub = this.service
      .getTickets(rideTicketsQuery({ view: this.view(), search: this.search(), page: this.pageNumber() }))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.refreshing.set(false);
          this.data.set(res);
          this.status.set('ready');
          this.today.set(riyadhToday());
          if (!(res?.data ?? []).length && this.pageNumber() > 1) this.goPage(this.pageNumber() - 1);
        },
        error: (err: HttpErrorResponse) => {
          this.refreshing.set(false);
          if (silent && this.status() === 'ready') return;
          this.status.set(isForbiddenError(err) ? 'forbidden' : err?.status === 0 ? 'unavailable' : 'error');
        },
      });
  }

  setView(v: RideTicketsView): void {
    if (v === this.view()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { view: v === 'open' ? null : v, page: null }, queryParamsHandling: 'merge' });
  }

  submitSearch(): void {
    const q = this.searchText.trim();
    if (q === this.search()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { q: q || null, page: null }, queryParamsHandling: 'merge' });
  }

  clearSearch(): void {
    this.searchText = '';
    this.submitSearch();
  }

  goPage(n: number): void {
    const page = Math.min(Math.max(1, n), this.totalPages());
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  open(t: Ticket): void {
    this.router.navigate([t.externalId], { relativeTo: this.route });
  }

  onRowKey(event: KeyboardEvent, t: Ticket): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(t);
    }
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  statusKey(t: Ticket): ComplaintStatus {
    return this.service.mapTicketStatus(t.status);
  }

  statusLabel(t: Ticket): string {
    const keys: Record<string, string> = {
      new: 'new', pending: 'pending', in_progress: 'inProgress', replied: 'replied', resolved: 'resolved', closed: 'closed', bot: 'bot',
    };
    const id = `d3.complaints.status.${keys[this.statusKey(t)] ?? 'new'}`;
    const text = this.translate.instant(id);
    return text !== id ? text : t.statusName || String(t.status);
  }

  tone(t: Ticket): string {
    return rideTicketTone(this.statusKey(t));
  }

  /** The time the list sorts by: the last message, else the last update, else creation. */
  time(t: Ticket): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, t.lastMessageAtUtc || t.updatedAt || t.createdAt || null, this.today());
  }

  initials(name: string | null): string {
    return rideSafetyInitials(name || '');
  }
}
