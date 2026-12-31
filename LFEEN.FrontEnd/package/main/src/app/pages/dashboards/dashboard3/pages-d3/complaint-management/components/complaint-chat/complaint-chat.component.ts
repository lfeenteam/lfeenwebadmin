import { AfterViewChecked, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, computed, inject, signal } from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription, finalize } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { CLIENT_TICKET_STATUS, ChatMessage, ClientChatMessage, Complaint, clientPhoneUnlessName, isClosedTicketStatus, ticketActions } from '../../interfaces/complaint.model';
import { ComplaintService } from '../../services/complaint.service';
import { ClientSupportHubService, NewMessageEvent } from '../../../../services/client-support-hub.service';
import { LoginService } from '../../../../services/login/login.service';
import { appLocale } from 'src/app/utils/locale-format.util';
import { TextDirPipe } from 'src/app/pipes/text-dir.pipe';
import { RouterLink } from '@angular/router';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';

/** BUG-4459: the ticket's own read — 'loading' until it lands, 'forbidden' on a 403. */
export type ChatLoadState = 'ready' | 'loading' | 'forbidden';

@Component({
  selector: 'app-complaint-chat',
  standalone: true,
  imports: [A11yModule, CommonModule, FormsModule, TablerIconsModule, TranslateModule, TextDirPipe, RouterLink, DashboardEmptyComponent],
  templateUrl: './complaint-chat.component.html',
  styleUrl: './complaint-chat.component.scss'
})
export class ComplaintChatComponent implements OnChanges, OnDestroy, AfterViewChecked {
  @Input() complaint!: Complaint;
  @Input() viewOnly = false;
  /** BUG-4459: a 403 shows "no permission" instead of an empty thread ("no messages yet"). */
  @Input() loadState: ChatLoadState = 'ready';
  @Output() close = new EventEmitter<void>();
  @Output() resolve = new EventEmitter<void>();
  /** Fired once the current agent's first reply successfully claims a previously
   * unassigned ticket — lets the parent drop it out of the Queue-priority list right away. */
  @Output() claimed = new EventEmitter<{ complaintId: string; agentUserId: string; agentName: string }>();
  /** BUG-3906: the auto-claim before a reply/close hit TICKET_ASSIGN_CONFLICT (another agent
   * took the ticket meanwhile) — the parent reloads the ticket so the real assignee shows.
   * BUG-4473: also fired when the reply/close itself is refused because the ticket changed
   * elsewhere (e.g. 422 TICKET_CLOSED), so a now-closed ticket turns read-only on its own. */
  @Output() claimConflict = new EventEmitter<string>();

  @ViewChild('messagesContainer') private messagesContainer!: ElementRef<HTMLDivElement>;

  private service = inject(ComplaintService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private hub = inject(ClientSupportHubService);
  private loginService = inject(LoginService);
  /** BUG-2739 / BUG-4117: what this admin may do on a client ticket, one ClientTickets
   * permission per action — Complaints.* or MerchantTickets.* no longer open anything here. */
  private readonly actions = computed(() => ticketActions(this.loginService.permissions(), 'customer'));
  /** The reply box — ClientTickets.Reply. */
  readonly canReply = computed(() => this.actions().reply);
  /** «إغلاق وحل الشكوى» — ClientTickets.Update. */
  readonly canClose = computed(() => this.actions().update);
  /**
   * BUG-4117: the API takes an agent's reply only once the ticket is with an agent (400
   * TICKET_NOT_ASSIGNED while it is still with the bot). Replying claims an unassigned ticket
   * first, which needs ClientTickets.Claim — without it the reply box gives way to a notice.
   */
  get replyNeedsAssignee(): boolean {
    return !!this.complaint && !this.complaint.assignedAdminName && !this.actions().claim;
  }
  /** BUG-4107: the client's profile link shows only for admins who can open the clients page. */
  private readonly canOpenClients = computed(() =>
    canAccessPage(PAGE_ACCESS.clients, this.loginService.permissions(), this.loginService.sidebar()));
  /** BUG-3904: a finished session opens read-only from anywhere (e.g. a notification deep
   * link on the open-tickets tab), not only from the resolved/ratings tabs — the API refuses
   * to close it again or take a reply on it. */
  get readOnly(): boolean {
    return this.viewOnly || !!this.complaint?.resolved;
  }
  private hubSubs = new Subscription();
  private ticketScopedSubs = new Subscription();

  messageText = '';
  /** BUG-3905: same limit as the API (ClientSupportMessage.Body is nvarchar(4000)). */
  readonly maxMessageLength = 4000;
  sending = signal(false);
  clientOnline = signal(false);
  clientTyping = signal(false);
  /** BUG-4028: the client's app repeats isTyping:true while they type and may never send
   * isTyping:false (app closed mid-typing, the core sends nothing on their disconnect) —
   * so "typing…" clears itself this long after the last signal. */
  private static readonly CLIENT_TYPING_TIMEOUT_MS = 6000;
  private clientTypingTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldScroll = false;
  private lastTypingEmitAt = 0;

  loadingOlderMessages = signal(false);
  hasMoreMessages = signal(false);
  /** Set right before prepending older messages so ngAfterViewChecked can restore the
   * scroll offset instead of jumping — otherwise the container snaps back to the top. */
  private pendingScrollAdjustment: { previousScrollHeight: number; previousScrollTop: number } | null = null;

  /** The chat can be on screen twice (complaints page + floating chat), so the close
   * dialog's aria ids are unique per instance. */
  private static nextInstanceId = 0;
  readonly closeDialogId = `chat-close-dialog-${++ComplaintChatComponent.nextInstanceId}`;

  closeNote = '';
  showCloseDialog = signal(false);
  closingTicket = signal(false);
  closeError = signal<string | null>(null);

  /** BUG-4027: the live connection is down and retrying — shown above the thread. */
  readonly hubReconnecting = this.hub.reconnecting;
  private resyncSub: Subscription | null = null;

  constructor() {
    // NewMessage carries its own chatExternalId, so it's safe to keep subscribed
    // for the component's whole lifetime and filter inside the handler.
    this.hubSubs.add(
      this.hub.newMessage$.subscribe(event => this.onIncomingMessage(event))
    );
    // BUG-4027: messages sent while the hub was down are never replayed — re-read them.
    this.hubSubs.add(
      this.hub.resynced$.subscribe(() => this.resyncOpenChat())
    );
  }

  /** After the hub comes back: adds the messages this session got meanwhile and refreshes its
   * status/assignee (the server may have handed it back to the bot while the agent was away). */
  private resyncOpenChat(): void {
    const ticketId = this.complaint?.id;
    const chatId = this.complaint?.chatExternalId;
    if (!ticketId || !chatId) return;

    // BUG-4028: presence/typing events sent while we were down are gone too — drop what we
    // showed rather than keep a stale "online"/"typing…"; the next event sets it again.
    this.clientOnline.set(false);
    this.clearClientTyping();

    this.resyncSub?.unsubscribe();
    this.resyncSub = this.service.getClientChatById(chatId).subscribe({
      next: chat => {
        if (!this.complaint || this.complaint.id !== ticketId) return;
        const session = chat.sessions.find(s => s.externalId === ticketId);
        if (!session) return;

        const known = new Set(this.complaint.messages.map(m => m.id));
        const missed = this.service.mapClientChatMessages(session.messages).filter(m => !known.has(m.id));
        let messages = this.complaint.messages;
        if (missed.length) {
          messages = this.service.labelOptionReplies(
            [...messages, ...missed].sort((a, b) => Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc) || 0)
          );
          this.shouldScroll = true;
        }

        this.complaint = {
          ...this.complaint,
          messages,
          status: this.service.mapClientTicketStatus(session.status),
          resolved: isClosedTicketStatus(session.status, session.closedAtUtc),
          assignedAdminName: session.assignedAgentName,
        };
        if (missed.length) this.hub.markSeen(chatId);
      },
      // Best effort — the thread already on screen stays as it is.
      error: () => undefined,
    });
  }

  private subscribeTicketScopedEvents(): void {
    // typingIndicator$ carries no chat id (scoped implicitly to whichever room the
    // connection is currently joined to). Re-creating these subscriptions fresh on every
    // ticket switch — instead of keeping one long-lived subscription for the component's
    // whole lifetime — means we simply aren't listening at all during a switch, so a stale
    // event for the ticket we just left can't be misattributed to the ticket we just opened.
    this.ticketScopedSubs = new Subscription();
    this.ticketScopedSubs.add(
      this.hub.typingIndicator$.subscribe(event => {
        if (event.isAgent) return;
        if (event.isTyping) this.markClientTyping();
        else this.clearClientTyping();
      })
    );
    // BUG-4028: the client opening/leaving this chat. Agent joins (ours or a colleague's)
    // fire the same events and are ignored.
    this.ticketScopedSubs.add(
      this.hub.participantOnline$.subscribe(event => {
        if (event.isAgent) return;
        this.clientOnline.set(true);
      })
    );
    this.ticketScopedSubs.add(
      this.hub.participantOffline$.subscribe(event => {
        if (event.isAgent) return;
        this.clientOnline.set(false);
        this.clearClientTyping();
      })
    );
    this.ticketScopedSubs.add(
      this.hub.sessionResolved$.subscribe(event => {
        if (!this.complaint || event.sessionExternalId !== this.complaint.id) return;
        this.complaint = {
          ...this.complaint,
          status: this.service.mapClientTicketStatus(event.status),
          resolved: event.status === 'Resolved' || event.status === 'Closed' || event.status === 'ClosedByClient' || event.status === 'ClosedByAdmin',
        };
      })
    );
    // Another agent's session ends (idle/disconnected) and the bot resumes or it's
    // requeued — reflect that on the open chat so its assignee/status stay accurate.
    this.ticketScopedSubs.add(
      this.hub.agentReleased$.subscribe(event => {
        if (!this.complaint || event.sessionExternalId !== this.complaint.id) return;
        this.complaint = {
          ...this.complaint,
          assignedAdminName: null,
          status: this.service.mapClientTicketStatus(event.requeued ? 'PendingAgent' : 'BotHandling'),
        };
      })
    );
  }

  ngOnChanges(changes: SimpleChanges): void {
    this.shouldScroll = true;

    const complaintChange = changes['complaint'];
    if (complaintChange) {
      this.dropCloseDialogIfClosedElsewhere(complaintChange.previousValue, complaintChange.currentValue);
      const previousId = complaintChange.previousValue?.id;
      const currentId = complaintChange.currentValue?.id;
      if (previousId !== currentId) {
        this.ticketScopedSubs.unsubscribe();
        this.clientOnline.set(false);
        this.clearClientTyping();
        this.loadingOlderMessages.set(false);

        const previousChatId: string | undefined = complaintChange.previousValue?.chatExternalId;
        const currentChatId: string | undefined = complaintChange.currentValue?.chatExternalId;

        const leave = previousChatId ? this.hub.leaveChat(previousChatId) : Promise.resolve();
        leave.then(() => {
          if (!currentChatId || this.complaint?.chatExternalId !== currentChatId) return;
          return this.hub.joinChat(currentChatId).then(() => {
            this.hub.markSeen(currentChatId);
            this.subscribeTicketScopedEvents();
          });
        });
      }

      // BUG-4578: every complaint the parent hands in replaces the thread on screen with its own
      // messages, so "are there older ones" must follow it too — not only when the id changes.
      // Opening a row shows the list row first (no hasMoreMessages) and then its detail under
      // the same id; reading it only on the id change left it false and never loaded older pages.
      this.hasMoreMessages.set(this.complaint?.hasMoreMessages ?? false);
      this.pendingScrollAdjustment = null;
    }
  }

  /** BUG-4473: the reload after a refused close shows the same ticket now closed — the dialog
   * (hidden by readOnly) has nothing left to do, so drop it and keep its reason as a toast,
   * like the host ticket page. */
  private dropCloseDialogIfClosedElsewhere(previous: Complaint | undefined, current: Complaint | undefined): void {
    if (!this.showCloseDialog() || !previous || !current) return;
    if (previous.id !== current.id || previous.resolved || !current.resolved) return;
    const reason = this.closeError();
    this.showCloseDialog.set(false);
    this.closeNote = '';
    this.closeError.set(null);
    if (reason) this.toastr.error(reason);
  }

  /** Claims the ticket for the current agent only when they actually reply — merely
   * opening the chat (e.g. by mistake) must not claim it and lock out other agents.
   * BUG-4117: skipped without ClientTickets.Claim — the API would refuse it, and closing
   * doesn't need it (the API closes a ticket whoever holds it). */
  private claimTicketIfUnassigned(): Promise<void> {
    // assignedAdminUserId is never populated for client tickets (the backend only
    // returns the assignee's name) — guard on the name instead.
    if (!this.complaint || this.complaint.assignedAdminName || !this.actions().claim) return Promise.resolve();
    const user = this.loginService.getUser();
    if (!user?.userId) return Promise.resolve();

    const ticketId = this.complaint.id;
    return new Promise((resolve, reject) => {
      this.service.claimClientTicket(ticketId).subscribe({
        next: () => {
          if (this.complaint?.id === ticketId) {
            this.complaint = { ...this.complaint, assignedAdminUserId: user.userId, assignedAdminName: user.fullName };
          }
          this.claimed.emit({ complaintId: ticketId, agentUserId: user.userId, agentName: user.fullName });
          resolve();
        },
        // BUG-3906: another agent already holds the ticket — stop here so the reply/close
        // doesn't land in their ticket. Any other claim failure keeps the old behaviour
        // (carry on and let the send/close call itself decide).
        error: err => this.service.isAssignConflict(err) ? reject(err) : resolve(),
      });
    });
  }

  /** BUG-3906: shows the API's own conflict message (it names the current assignee) and asks
   * the parent to reload the ticket so the chat shows who really has it. */
  private onClaimConflict(err: unknown, ticketId: string): string {
    const message = this.service.assignErrorMessage(err) ?? this.translate.instant('d3.toast.errorOp');
    this.claimConflict.emit(ticketId);
    return message;
  }

  /** Statuses the API uses when a write is refused because the ticket changed elsewhere
   * (closed, gone, or taken) — the same set the host ticket page reloads on, plus 422. */
  private static readonly STALE_TICKET_STATUSES = [400, 404, 409, 422];

  /** BUG-4473: a reply/close refused because the ticket changed elsewhere (e.g. 422
   * TICKET_CLOSED) shows the API's own reason and asks the parent to reload the ticket, so
   * the composer and the close button go away once it reads as closed. Any other failure
   * (500, network…) returns null and keeps the caller's old generic message, with no reload. */
  private onStaleTicketWrite(err: unknown, ticketId: string): string | null {
    const status = err instanceof HttpErrorResponse ? err.status : 0;
    if (!ComplaintChatComponent.STALE_TICKET_STATUSES.includes(status)) return null;
    this.claimConflict.emit(ticketId);
    return this.service.assignErrorMessage(err);
  }

  ngOnDestroy(): void {
    this.hub.leaveChat(this.complaint?.chatExternalId);
    this.clearClientTyping();
    this.resyncSub?.unsubscribe();
    this.hubSubs.unsubscribe();
    this.ticketScopedSubs.unsubscribe();
  }

  ngAfterViewChecked(): void {
    if (this.pendingScrollAdjustment) {
      const container = this.messagesContainer?.nativeElement;
      if (container) {
        const { previousScrollHeight, previousScrollTop } = this.pendingScrollAdjustment;
        container.scrollTop = container.scrollHeight - previousScrollHeight + previousScrollTop;
      }
      this.pendingScrollAdjustment = null;
      return;
    }
    if (this.shouldScroll) {
      this.scrollToBottom();
      this.shouldScroll = false;
    }
  }

  /** Fires on every scroll of the messages panel — loadOlderMessages() itself guards
   * against redundant/concurrent calls, so this only needs to check the trigger zone. */
  onMessagesScroll(): void {
    const container = this.messagesContainer?.nativeElement;
    if (container && container.scrollTop <= 80) {
      this.loadOlderMessages();
    }
  }

  private loadOlderMessages(): void {
    if (!this.complaint || this.loadingOlderMessages() || !this.hasMoreMessages()) return;
    const oldest = this.complaint.messages[0];
    if (!oldest) return;

    const ticketId = this.complaint.id;

    this.loadingOlderMessages.set(true);
    this.service.getClientTicketMessages(ticketId, oldest.id)
      .pipe(finalize(() => this.loadingOlderMessages.set(false)))
      .subscribe({
        next: page => {
          if (!this.complaint || this.complaint.id !== ticketId) return;
          // BUG-4578: the parent replaced the thread (same ticket, a fresh read) while this page
          // was on its way — it no longer sits right before the thread on screen, so drop it.
          if (this.complaint.messages[0]?.id !== oldest.id) return;
          // Captured right before the DOM-affecting mutation (not when the request was
          // fired) so the very next ngAfterViewChecked sees a change to correct for.
          const container = this.messagesContainer?.nativeElement;
          this.pendingScrollAdjustment = container
            ? { previousScrollHeight: container.scrollHeight, previousScrollTop: container.scrollTop }
            : null;
          const older = this.service.mapClientChatMessages(page.messages);
          // Relabel the merged thread: a reply loaded earlier may answer a bot prompt in this page.
          this.complaint = {
            ...this.complaint,
            messages: this.service.labelOptionReplies([...older, ...this.complaint.messages]),
          };
          this.hasMoreMessages.set(page.hasMore);
        },
      });
  }

  private onIncomingMessage(event: NewMessageEvent): void {
    if (!this.complaint || event.chatExternalId !== this.complaint.chatExternalId) return;
    if (this.complaint.messages.some(m => m.id === event.externalId)) return;

    const message: ChatMessage = this.service.mapClientChatMessage({
      externalId: event.externalId,
      senderType: event.senderType,
      senderName: event.senderName,
      body: event.body,
      options: this.service.parseHubOptions(event.optionsJson),
      attachment: event.attachment,
      createdAt: event.createdAt,
      kind: event.kind,
      eventType: event.eventType,
    });

    this.appendMessage(message);
    // BUG-4028: the client's message landed, so they've stopped typing it.
    if (message.senderRole === 'client') this.clearClientTyping();
    // This chat is open on screen right now, so mark it seen as soon as the message lands.
    this.hub.markSeen(event.chatExternalId);
  }

  /** Adds one message to the end of the open thread and scrolls to it. Callers check for
   * duplicates first (same externalId from the hub, the POST response or a resync). */
  private appendMessage(message: ChatMessage): void {
    this.shouldScroll = true;
    this.complaint = {
      ...this.complaint,
      messages: this.service.labelOptionReplies([...this.complaint.messages, message]),
    };
  }

  /** BUG-4118: shows the agent's reply from the POST response, so it appears even while the
   * hub is down or late. The hub's NewMessage / a resync for the same externalId is then
   * skipped by their own duplicate checks — and if the hub got here first, this is skipped. */
  private onReplySent(ticketId: string, sent: ClientChatMessage | null): void {
    if (!sent || !this.complaint || this.complaint.id !== ticketId) return;
    if (this.complaint.messages.some(m => m.id === sent.externalId)) return;
    this.appendMessage(this.service.mapClientChatMessage({
      ...sent,
      senderName: sent.senderName || this.loginService.getUser()?.fullName || '',
    }));
  }

  /** BUG-4028: shows "typing…" and (re)starts the timer that hides it if no new signal comes. */
  private markClientTyping(): void {
    this.clientTyping.set(true);
    if (this.clientTypingTimer) clearTimeout(this.clientTypingTimer);
    this.clientTypingTimer = setTimeout(() => {
      this.clientTypingTimer = null;
      this.clientTyping.set(false);
    }, ComplaintChatComponent.CLIENT_TYPING_TIMEOUT_MS);
  }

  private clearClientTyping(): void {
    if (this.clientTypingTimer) {
      clearTimeout(this.clientTypingTimer);
      this.clientTypingTimer = null;
    }
    this.clientTyping.set(false);
  }

  onResolve(): void {
    if (!this.canClose() || this.readOnly) return;
    this.closeError.set(null);
    this.showCloseDialog.set(true);
  }

  cancelClose(): void {
    this.showCloseDialog.set(false);
    this.closeNote = '';
    this.closeError.set(null);
  }

  /** BUG-4093: Esc dismisses the close dialog — but not while the close request is in flight. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (!this.showCloseDialog() || this.readOnly || this.closingTicket()) return;
    this.cancelClose();
  }

  confirmClose(): void {
    if (this.closingTicket() || !this.complaint || !this.canClose() || this.readOnly) return;
    this.closingTicket.set(true);
    this.closeError.set(null);
    const note = this.closeNote.trim() || undefined;
    const ticketId = this.complaint.id;
    this.claimTicketIfUnassigned().then(() => {
      this.service.updateClientTicketStatus(ticketId, CLIENT_TICKET_STATUS.ClosedByAdmin, note).subscribe({
        next: () => {
          this.closingTicket.set(false);
          this.showCloseDialog.set(false);
          this.closeNote = '';
          this.resolve.emit();
        },
        error: (err: unknown) => {
          this.closingTicket.set(false);
          // BUG-4473: closed elsewhere meanwhile — the API's reason, and the ticket reloads.
          this.closeError.set(this.onStaleTicketWrite(err, ticketId) ?? this.translate.instant('d3.toast.errorOp'));
        },
      });
    }, err => {
      this.closingTicket.set(false);
      this.closeError.set(this.onClaimConflict(err, ticketId));
    });
  }

  send(): void {
    const text = this.messageText.trim();
    if (!text || this.sending() || !this.canReply() || this.replyNeedsAssignee || this.readOnly) return;
    // BUG-3905: stop an over-long reply here (button and Enter both land in send())
    // and keep the text so the agent can shorten it.
    if (text.length > this.maxMessageLength) {
      this.toastr.error(this.translate.instant('d3.complaints.chat.tooLong'));
      return;
    }

    this.messageText = '';
    this.hub.sendTyping(this.complaint.chatExternalId, false);

    // BUG-4118: the reply shows from whichever lands first — the POST response or the hub's
    // NewMessage — and the same externalId is never added twice.
    this.sending.set(true);
    const ticketId = this.complaint.id;
    this.claimTicketIfUnassigned().then(() => {
      // ticketId, not this.complaint.id — the agent may have opened another ticket meanwhile.
      this.service.sendClientTicketMessage(ticketId, text)
        .pipe(finalize(() => this.sending.set(false)))
        .subscribe({
          next: sent => this.onReplySent(ticketId, sent),
          error: (err: unknown) => {
            // Restore what the agent typed — a failed send shouldn't lose their message.
            this.restoreFailedReply(ticketId, text);
            // BUG-3905: only the API's too-long rejection gets its own message; every other
            // failure keeps the generic toast.
            const tooLong = err instanceof HttpErrorResponse
              && err.error?.errorCode === 'SUPPORT_CHAT_MESSAGE_TOO_LONG';
            if (tooLong) {
              this.toastr.error(this.translate.instant('d3.complaints.chat.tooLong'));
              return;
            }
            // BUG-4473: e.g. the ticket was closed in another tab — say so and reload it.
            this.toastr.error(this.onStaleTicketWrite(err, ticketId) ?? this.translate.instant('d3.toast.errorOp'));
          },
        });
    }, err => {
      // Nothing was sent — give the agent their text back with the reason.
      this.sending.set(false);
      this.restoreFailedReply(ticketId, text);
      this.toastr.error(this.onClaimConflict(err, ticketId));
    });
  }

  /** BUG-4336: the composer stays editable while a reply is in flight, so on failure the
   * reply goes back in front of whatever the agent typed meanwhile instead of replacing it.
   * If the agent has moved to another ticket, the reply isn't put in that ticket's composer
   * (it would go to the wrong client) — the error toast still shows. */
  private restoreFailedReply(ticketId: string, text: string): void {
    if (this.complaint?.id !== ticketId) return;
    const typedMeanwhile = this.messageText.trim();
    this.messageText = typedMeanwhile ? `${text} ${typedMeanwhile}` : text;
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.send();
    }
  }

  onComposerInput(): void {
    if (this.readOnly || !this.complaint) return;
    const now = Date.now();
    if (now - this.lastTypingEmitAt < 2000) return;
    this.lastTypingEmitAt = now;
    this.hub.sendTyping(this.complaint.chatExternalId, true);
  }

  onComposerBlur(): void {
    if (this.readOnly || !this.complaint) return;
    this.hub.sendTyping(this.complaint.chatExternalId, false);
  }

  get avatarColor(): string {
    const colors = ['teal', 'blue', 'orange', 'purple', 'green'];
    const code = (this.complaint?.clientInitials ?? 'A').charCodeAt(0);
    return colors[code % colors.length];
  }

  get displayClientName(): string {
    return this.translate.currentLang === 'en'
      ? this.complaint.clientNameEn ?? this.complaint.clientName
      : this.complaint.clientName;
  }

  /** BUG-4107: the phone under the ticket number — hidden when the name shown already is it. */
  get clientPhoneLine(): string | null {
    return clientPhoneUnlessName(this.displayClientName, this.complaint?.clientPhone);
  }

  /** BUG-4107: router commands to the client's profile, or null when unknown / not permitted. */
  get clientLink(): string[] | null {
    const userId = this.complaint?.clientUserId;
    if (!userId || !this.canOpenClients()) return null;
    const lang = this.translate.currentLang === 'en' ? 'en' : 'ar';
    return ['/', lang, 'd3', 'clients', userId];
  }

  /** BUG-2721: a date separator goes before the first message of every local day, not just
   * once at the top — otherwise later days' messages read as if they were the first day's.
   * Messages with an unparseable date never open a day; they're compared against the last
   * valid date before them. */
  startsNewDay(index: number): boolean {
    const messages = this.complaint?.messages ?? [];
    const day = this.messageDayKey(messages[index]);
    if (!day) return false;
    for (let i = index - 1; i >= 0; i--) {
      const previousDay = this.messageDayKey(messages[i]);
      if (previousDay) return previousDay !== day;
    }
    return true;
  }

  private messageDayKey(message: ChatMessage | undefined): string | null {
    if (!message?.createdAtUtc) return null;
    const createdAt = new Date(message.createdAtUtc);
    return isNaN(createdAt.getTime()) ? null : createdAt.toDateString();
  }

  dateSeparatorLabel(message: ChatMessage): string {
    if (!message?.createdAtUtc) return '';

    const isEn = this.translate.currentLang === 'en';
    const createdAt = new Date(message.createdAtUtc);
    if (isNaN(createdAt.getTime())) return '';
    const time = createdAt.toLocaleTimeString(appLocale(isEn ? 'en' : 'ar'), { hour: '2-digit', minute: '2-digit' });

    if (createdAt.toDateString() === new Date().toDateString()) {
      return isEn ? `Today - ${time}` : `اليوم - ${time}`;
    }

    const day = createdAt.toLocaleDateString(appLocale(isEn ? 'en' : 'ar'), { year: 'numeric', month: 'short', day: 'numeric' });
    return `${day} - ${time}`;
  }

  get dialogDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** BUG-4336: not while a reply is in flight — send() ignores it then, so the button says so. */
  get canSend(): boolean {
    return !!this.messageText.trim() && !this.sending();
  }

  isImageAttachment(attachment: { contentType: string }): boolean {
    return attachment.contentType.startsWith('image/');
  }

  displayMessageContent(message: ChatMessage): string {
    return this.translate.currentLang === 'en'
      ? message.contentEn ?? message.content
      : message.content;
  }

  /** BUG-4464: the core's event text speaks to the client ("أنهيت المحادثة"), so known events
   * get a staff-facing line. Events that name the agent (joined / left) and unknown types keep
   * the core's own text, since it carries the name. Literal keys so the i18n check sees them. */
  private static readonly EVENT_TEXT_KEYS: Record<string, string> = {
    EscalatedToAgent: 'd3.complaints.chat.events.escalatedToAgent',
    ConversationResolved: 'd3.complaints.chat.events.conversationResolved',
    ConversationEndedByClient: 'd3.complaints.chat.events.conversationEndedByClient',
    ConversationClosedByAgent: 'd3.complaints.chat.events.conversationClosedByAgent',
    RatingRequested: 'd3.complaints.chat.events.ratingRequested',
  };

  displayEventText(message: ChatMessage): string {
    const key = message.eventType ? ComplaintChatComponent.EVENT_TEXT_KEYS[message.eventType] : undefined;
    return key ? this.translate.instant(key) : this.displayMessageContent(message);
  }

  displayMessageTime(message: ChatMessage): string {
    return this.translate.currentLang === 'en'
      ? message.timestampEn ?? message.timestamp
      : message.timestamp;
  }

  /** BUG-4548: scroll only the messages panel. scrollIntoView() also scrolled every clipping
   * ancestor (.chat-column, .content-area, .board — all overflow: hidden), which pushed the chat
   * header out of view under the tickets list with no way for the user to scroll it back. */
  private scrollToBottom(): void {
    const container = this.messagesContainer?.nativeElement;
    if (!container) return;
    try {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    } catch {
      container.scrollTop = container.scrollHeight;
    }
  }
}
