import { Injectable, signal } from '@angular/core';
import * as signalR from '@microsoft/signalr';
import { Subject } from 'rxjs';
import { LoginService } from './login/login.service';
import { environment } from 'src/environments/environment';
import { ENDLESS_HUB_RETRY, hubRetryDelay } from './hub-retry.util';

export interface HubMessageAttachment {
  fileName: string;
  url: string;
  contentType: string;
}

export interface NewClientTicketEvent {
  sessionExternalId: string;
  sessionNumber: string;
  department: string;
  createdAt: string;
}

export interface SessionEscalatedEvent {
  sessionExternalId: string;
  sessionNumber: string;
  department: string;
  createdAt: string;
}

// ChatMessageBroadcast — fires for any message in a room this connection has joined.
export interface NewMessageEvent {
  externalId: string;
  chatExternalId: string;
  senderType: string;
  senderName: string;
  body: string;
  optionsJson: string | null;
  attachment: HubMessageAttachment | null;
  // Same field name as the REST message DTO (there's no `sentAt` on this event).
  createdAt: string;
  /** BUG-4464: "Message" | "Event" — optional, the hub may not send it. */
  kind?: string | null;
  eventType?: string | null;
}

// Personal notification to the assigned agent when a client messages a ticket that
// isn't the one currently open in this tab.
export interface NewClientMessageEvent {
  chatExternalId: string;
  sessionExternalId: string;
  senderName: string;
  preview: string;
  sentAt: string;
}

// Personal variant (to the claiming agent) carries sessionExternalId; the room
// broadcast to everyone else doesn't.
export interface SessionClaimedEvent {
  sessionExternalId?: string;
  status: string;
  agentName: string;
}

export interface AgentReleasedEvent {
  sessionExternalId: string;
  reason: string;
  requeued: boolean;
}

// Personal — only sent to the agent who lost the session.
export interface SessionReleasedEvent {
  sessionExternalId: string;
  reason: string;
  requeued: boolean;
}

export interface SessionResolvedEvent {
  sessionExternalId: string;
  status: string;
}

export interface MessagesSeenEvent {
  readerType: string;
  readAtUtc: string;
}

export interface TypingIndicatorEvent {
  userId: string;
  isAgent: boolean;
  isTyping: boolean;
}

/** BUG-4028: someone joined (ParticipantOnline) or left (ParticipantOffline) the chat room
 * this connection is in. Like TypingIndicator it carries no chat id. */
export interface ParticipantPresenceEvent {
  userId: string;
  isAgent: boolean;
}

// Single shared SignalR connection for the Client Support Hub. Connect once when
// entering the d3 section (AppDashboard3Component) and keep it alive across
// navigation — do not reconnect per ticket/component per the API's integration guide.
@Injectable({ providedIn: 'root' })
export class ClientSupportHubService {
  private connection: signalR.HubConnection | null = null;
  private startPromise: Promise<void> | null = null;
  private joinedChatId: string | null = null;

  private readonly _newClientTicket = new Subject<NewClientTicketEvent>();
  private readonly _sessionEscalated = new Subject<SessionEscalatedEvent>();
  private readonly _newMessage = new Subject<NewMessageEvent>();
  private readonly _newClientMessage = new Subject<NewClientMessageEvent>();
  private readonly _sessionClaimed = new Subject<SessionClaimedEvent>();
  private readonly _agentReleased = new Subject<AgentReleasedEvent>();
  private readonly _sessionReleased = new Subject<SessionReleasedEvent>();
  private readonly _sessionResolved = new Subject<SessionResolvedEvent>();
  private readonly _messagesSeen = new Subject<MessagesSeenEvent>();
  private readonly _typingIndicator = new Subject<TypingIndicatorEvent>();
  private readonly _participantOnline = new Subject<ParticipantPresenceEvent>();
  private readonly _participantOffline = new Subject<ParticipantPresenceEvent>();

  readonly newClientTicket$ = this._newClientTicket.asObservable();
  readonly sessionEscalated$ = this._sessionEscalated.asObservable();
  readonly newMessage$ = this._newMessage.asObservable();
  readonly newClientMessage$ = this._newClientMessage.asObservable();
  readonly sessionClaimed$ = this._sessionClaimed.asObservable();
  readonly agentReleased$ = this._agentReleased.asObservable();
  readonly sessionReleased$ = this._sessionReleased.asObservable();
  readonly sessionResolved$ = this._sessionResolved.asObservable();
  readonly messagesSeen$ = this._messagesSeen.asObservable();
  readonly typingIndicator$ = this._typingIndicator.asObservable();
  readonly participantOnline$ = this._participantOnline.asObservable();
  readonly participantOffline$ = this._participantOffline.asObservable();

  /** Fires after the connection comes back (automatic reconnect or a fresh start) — the hub
   * never replays what was sent while it was down, so screens re-read their data from REST. */
  private readonly _resynced = new Subject<void>();
  readonly resynced$ = this._resynced.asObservable();

  readonly connected = signal(false);
  /** True only while a connection that should be up is down (not during the very first
   * connect), so screens can show a "reconnecting" hint without flashing it on load. */
  readonly reconnecting = signal(false);

  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private restartAttempt = 0;

  constructor(private loginService: LoginService) {
    // The login page lives inside Dashboard3Component, so its ngOnDestroy doesn't run
    // on logout — close the hub here, or it stays open (and reconnecting) signed out.
    this.loginService.loggingOut$.subscribe(() => this.disconnect());

    // BUG-4027: bring a closed connection back as soon as the network or the tab returns,
    // instead of waiting for the next scheduled retry (or a reload).
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.ensureConnected());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.ensureConnected();
      });
    }
  }

  connect(): void {
    if (this.connection) {
      // Called on every navigation — a connection that's down gets another try.
      this.ensureConnected();
      return;
    }

    const connection = new signalR.HubConnectionBuilder()
      .withUrl(`${environment.apiBaseUrl}/hubs/client-support`, {
        accessTokenFactory: () => this.loginService.getToken() ?? '',
      })
      .withAutomaticReconnect(ENDLESS_HUB_RETRY)
      .build();

    this.registerHandlers(connection);

    connection.onreconnected(() => {
      if (this.connection !== connection) return;
      this.connected.set(true);
      this.reconnecting.set(false);
      if (this.joinedChatId) {
        connection.invoke('JoinChat', this.joinedChatId).catch(() => undefined);
      }
      this._resynced.next();
    });
    connection.onreconnecting(() => {
      if (this.connection !== connection) return;
      this.connected.set(false);
      this.reconnecting.set(true);
    });
    connection.onclose(() => {
      // disconnect() drops this.connection before stopping, so only an unexpected close
      // (e.g. the server closed it with an error) gets here with it still current.
      if (this.connection !== connection) return;
      this.connected.set(false);
      this.reconnecting.set(true);
      this.scheduleRestart();
    });

    this.connection = connection;
    this.restartAttempt = 0;
    this.startConnection(connection, false);
  }

  disconnect(): void {
    this.clearRestartTimer();
    this.restartAttempt = 0;
    this.joinedChatId = null;
    const connection = this.connection;
    // Cleared before stop(): stopping a reconnecting connection fires onclose synchronously,
    // and it must not read as an unexpected close and schedule a restart.
    this.connection = null;
    this.startPromise = null;
    this.connected.set(false);
    this.reconnecting.set(false);
    connection?.stop().catch(() => undefined);
  }

  /** Starts the current connection again if it's fully closed. No-op while it's connected,
   * connecting or already reconnecting on its own. */
  private ensureConnected(): void {
    const connection = this.connection;
    if (!connection || connection.state !== signalR.HubConnectionState.Disconnected) return;
    this.clearRestartTimer();
    this.startConnection(connection, true);
  }

  private startConnection(connection: signalR.HubConnection, isRestart: boolean): void {
    this.startPromise = connection
      .start()
      .then(() => {
        if (this.connection !== connection) return;
        this.restartAttempt = 0;
        this.connected.set(true);
        this.reconnecting.set(false);
        if (!isRestart) return;
        // A fresh connection has a new id and isn't in any chat room yet.
        if (this.joinedChatId) {
          connection.invoke('JoinChat', this.joinedChatId).catch(() => undefined);
        }
        this._resynced.next();
      })
      .catch(() => {
        if (this.connection !== connection) return;
        this.connected.set(false);
        // Automatic reconnect only covers a connection that was up — a failed start
        // (offline, server down, deploy) needs its own retry.
        if (isRestart) this.reconnecting.set(true);
        this.scheduleRestart();
      });
  }

  private scheduleRestart(): void {
    if (this.restartTimer || !this.connection) return;
    const delay = hubRetryDelay(this.restartAttempt++);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.ensureConnected();
    }, delay);
  }

  private clearRestartTimer(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  joinChat(chatExternalId: string | null | undefined): Promise<void> {
    if (!chatExternalId) return Promise.resolve();
    this.joinedChatId = chatExternalId;
    return this.invoke('JoinChat', chatExternalId);
  }

  leaveChat(chatExternalId: string | null | undefined): Promise<void> {
    if (!chatExternalId) return Promise.resolve();
    if (this.joinedChatId === chatExternalId) {
      this.joinedChatId = null;
    }
    return this.invoke('LeaveChat', chatExternalId);
  }

  sendTyping(chatExternalId: string | null | undefined, isTyping: boolean): void {
    if (!chatExternalId) return;
    this.invoke('Typing', chatExternalId, isTyping);
  }

  // Call right after joining a chat, and again whenever NewMessage arrives while
  // that chat is the one open on screen.
  markSeen(chatExternalId: string | null | undefined): void {
    if (!chatExternalId) return;
    this.invoke('MarkSeen', chatExternalId);
  }

  private registerHandlers(connection: signalR.HubConnection): void {
    connection.on('NewClientTicket', (payload: NewClientTicketEvent) => this._newClientTicket.next(payload));
    connection.on('SessionEscalated', (payload: SessionEscalatedEvent) => this._sessionEscalated.next(payload));
    connection.on('NewMessage', (payload: NewMessageEvent) => this._newMessage.next(payload));
    connection.on('NewClientMessage', (payload: NewClientMessageEvent) => this._newClientMessage.next(payload));
    connection.on('SessionClaimed', (payload: SessionClaimedEvent) => this._sessionClaimed.next(payload));
    connection.on('AgentReleased', (payload: AgentReleasedEvent) => this._agentReleased.next(payload));
    connection.on('SessionReleased', (payload: SessionReleasedEvent) => this._sessionReleased.next(payload));
    connection.on('SessionResolved', (payload: SessionResolvedEvent) => this._sessionResolved.next(payload));
    connection.on('MessagesSeen', (payload: MessagesSeenEvent) => this._messagesSeen.next(payload));
    connection.on('TypingIndicator', (payload: TypingIndicatorEvent) => this._typingIndicator.next(payload));
    connection.on('ParticipantOnline', (payload: ParticipantPresenceEvent) => this._participantOnline.next(payload));
    connection.on('ParticipantOffline', (payload: ParticipantPresenceEvent) => this._participantOffline.next(payload));
  }

  private invoke(method: string, ...args: unknown[]): Promise<void> {
    const connection = this.connection;
    const startPromise = this.startPromise;
    if (!connection || !startPromise) return Promise.resolve();

    return startPromise
      .then(() => {
        // withAutomaticReconnect() can leave the connection in 'Reconnecting'/'Connecting'
        // between the initial start() resolving and a later invoke() call — sending in
        // that window is what produces server-side "No Connection with that ID" errors.
        if (connection.state !== signalR.HubConnectionState.Connected) {
          return;
        }
        return connection.invoke(method, ...args);
      })
      .catch(() => undefined);
  }
}
