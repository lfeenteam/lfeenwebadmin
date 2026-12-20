import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription, catchError, of } from 'rxjs';
import { ComplaintService } from 'src/app/pages/dashboards/dashboard3/pages-d3/complaint-management/services/complaint.service';
import { ClientSupportHubService } from 'src/app/pages/dashboards/dashboard3/services/client-support-hub.service';
import { Complaint } from 'src/app/pages/dashboards/dashboard3/pages-d3/complaint-management/interfaces/complaint.model';
import { ComplaintChatComponent } from 'src/app/pages/dashboards/dashboard3/pages-d3/complaint-management/components/complaint-chat/complaint-chat.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { PermissionService } from 'src/app/pages/dashboards/dashboard3/services/permission.service';

// Global floating action button (all d3 pages) surfacing the customer-support "Help
// Center" panel — a short list of active (non-closed) customer chats. Opening an item
// loads the chat inline, right here in the floating panel, instead of navigating away
// to the complaints page.
@Component({
  selector: 'app-client-chat-fab',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule, ComplaintChatComponent, AppPluralPipe],
  templateUrl: './client-chat-fab.component.html',
  styleUrl: './client-chat-fab.component.scss',
})
export class ClientChatFabComponent implements OnInit, OnDestroy {
  private service = inject(ComplaintService);
  private hub = inject(ClientSupportHubService);
  private translate = inject(TranslateService);
  private router = inject(Router);
  private perms = inject(PermissionService);
  private toastr = inject(ToastrService);
  private hubSubs = new Subscription();

  panelOpen = signal(false);
  loading = signal(false);
  /** BUG-4171: the last load failed — shown as an error, never as "no active conversations". */
  loadFailed = signal(false);
  activeChats = signal<Complaint[]>([]);
  // BUG-3898: total open chats from the server (totalCount), not just the ones listed —
  // the panel shows at most PANEL_LIMIT rows, but the badge/subtitle count them all.
  activeTotal = signal(0);
  selectedTicket = signal<Complaint | null>(null);
  openingTicketId = signal<string | null>(null);

  readonly badgeCount = computed(() => this.activeTotal());
  readonly badgeText = computed(() => (this.badgeCount() > 9 ? '9+' : String(this.badgeCount())));

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.loadActiveChats();
    this.watchLiveUpdates();
  }

  ngOnDestroy(): void {
    this.hubSubs.unsubscribe();
  }

  private watchLiveUpdates(): void {
    // Any of these can change the active-conversations list — refresh on each.
    this.hubSubs.add(this.hub.newClientTicket$.subscribe(() => this.loadActiveChats()));
    this.hubSubs.add(this.hub.sessionEscalated$.subscribe(() => this.loadActiveChats()));
    this.hubSubs.add(this.hub.sessionClaimed$.subscribe(() => this.loadActiveChats()));
    this.hubSubs.add(this.hub.sessionResolved$.subscribe(() => this.loadActiveChats()));
    this.hubSubs.add(this.hub.newClientMessage$.subscribe(() => this.loadActiveChats()));
    // BUG-4027: anything that changed while the hub was down — resync once it's back.
    this.hubSubs.add(this.hub.resynced$.subscribe(() => this.loadActiveChats()));
    this.hubSubs.add(
      this.hub.agentReleased$.subscribe(event => {
        if (event.requeued) this.loadActiveChats();
      })
    );
  }

  loadActiveChats(): void {
    // BUG-4171: the shell hides the button without ClientTickets.View; this guard keeps
    // a forbidden request from going out (e.g. a hub event after the permission is gone).
    if (!this.perms.has('ClientTickets.View')) return;
    this.loading.set(true);
    this.service
      // BUG-3898: open tickets only, filtered by the server (isOpen=true excludes
      // Resolved/ClosedByClient/ClosedByAdmin) — the same query as the complaints page's
      // customers tab — so closed tickets can no longer crowd open ones out of the page.
      .getClientTickets({ isOpen: true, page: 1, pageSize: ClientChatFabComponent.FETCH_SIZE })
      .pipe(catchError(() => of(null)))
      .subscribe(res => {
        this.loading.set(false);
        this.loadFailed.set(!res);
        if (!res) return;
        // Safety net: same closed set the chat screen treats as resolved.
        const open = res.data.filter(t => !ClientChatFabComponent.CLOSED_STATUSES.includes(t.status));
        const dropped = res.data.length - open.length;
        const active = open
          .sort((a, b) => {
            const aTime = new Date(a.lastMessageAtUtc ?? a.createdAt).getTime();
            const bTime = new Date(b.lastMessageAtUtc ?? b.createdAt).getTime();
            return bTime - aTime;
          })
          .slice(0, ClientChatFabComponent.PANEL_LIMIT);
        const total = typeof res.totalCount === 'number' ? res.totalCount - dropped : open.length;
        this.activeTotal.set(Math.max(total, open.length));
        this.activeChats.set(active.map(t => this.service.mapClientTicketToComplaint(t)));
      });
  }

  private static readonly CLOSED_STATUSES = ['Resolved', 'Closed', 'ClosedByClient', 'ClosedByAdmin'];
  // Fetch a little more than the panel shows so the newest-by-last-message sort has room.
  private static readonly FETCH_SIZE = 20;
  private static readonly PANEL_LIMIT = 10;

  togglePanel(): void {
    const opening = !this.panelOpen();
    this.panelOpen.set(opening);
    if (opening) {
      this.selectedTicket.set(null);
      this.loadActiveChats();
    }
  }

  closePanel(): void {
    this.panelOpen.set(false);
    this.selectedTicket.set(null);
    this.openingTicketId.set(null);
  }

  statusLabelKey(status: Complaint['status']): string {
    const map: Record<string, string> = {
      new: 'd3.complaints.status.new',
      bot: 'd3.complaints.status.bot',
      in_progress: 'd3.complaints.status.inProgress',
      closed: 'd3.complaints.status.closed',
      pending: 'd3.complaints.status.pending',
      replied: 'd3.complaints.status.replied',
      resolved: 'd3.complaints.status.resolved',
    };
    return map[status] ?? '';
  }

  // 'new'/'bot'/'pending' — no agent has replied yet, so both the dot and the pill stay in the
  // more urgent (dark/green) treatment; everything already being worked gets the neutral one.
  isUrgent(status: Complaint['status']): boolean {
    return status === 'new' || status === 'bot' || status === 'pending';
  }

  formatListTime(iso: string | null | undefined): string {
    if (!iso) return '';
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '';

    const now = new Date();
    const locale = appLocale(this.translate.currentLang);

    if (date.toDateString() === now.toDateString()) {
      return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    }

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) {
      return this.translate.instant('d3.chatFab.yesterday');
    }

    return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  }

  initials(name: string | null | undefined): string {
    return nameInitials(name, { fallback: '', singleWord: 1 });
  }

  // Loads the full chat thread inline and swaps the panel over to it — the ticket list's
  // getClientTickets() only carries summary fields, not the message thread, so the detail
  // (and then the richer chat-level view, which has the full history incl. the bot phase)
  // has to be fetched before the chat can be shown.
  openTicket(ticket: Complaint): void {
    if (this.openingTicketId()) return;
    this.openingTicketId.set(ticket.id);
    this.service.getClientTicketById(ticket.id).subscribe({
      next: detail => {
        const fallback = this.service.mapClientTicketDetailToComplaint(detail);
        if (!detail.chatExternalId) {
          this.openingTicketId.set(null);
          this.selectedTicket.set(fallback);
          return;
        }
        this.service.getClientChatById(detail.chatExternalId).subscribe({
          next: chat => {
            this.openingTicketId.set(null);
            this.selectedTicket.set(this.service.mapClientChatToComplaint(chat, fallback));
          },
          error: () => {
            this.openingTicketId.set(null);
            this.selectedTicket.set(fallback);
          },
        });
      },
      // BUG-4516: say so instead of a click that silently does nothing; a 404 means the
      // ticket was closed/removed after the list loaded, so refresh the list too.
      error: err => {
        this.openingTicketId.set(null);
        this.toastr.error(this.translate.instant('d3.chatFab.openError'));
        if (err?.status === 404) this.loadActiveChats();
      },
    });
  }

  backToList(): void {
    this.selectedTicket.set(null);
    this.loadActiveChats();
  }

  openAllChats(): void {
    this.closePanel();
    this.router.navigate([this.translate.currentLang || 'ar', 'd3', 'complaints'], {
      queryParams: { tab: 'customers' },
    });
  }
}
