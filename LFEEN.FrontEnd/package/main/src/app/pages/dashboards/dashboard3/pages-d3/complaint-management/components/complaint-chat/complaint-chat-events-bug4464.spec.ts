import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';
import { ComplaintChatComponent } from './complaint-chat.component';
import { ComplaintService } from '../../services/complaint.service';
import { ClientSupportHubService, NewMessageEvent } from '../../../../services/client-support-hub.service';
import { LoginService } from '../../../../services/login/login.service';
import { PermissionService } from '../../../../services/permission.service';
import { ClientChat, ClientTicketDetail, isChatEvent } from '../../interfaces/complaint.model';

/**
 * BUG-4464: the core keeps conversation events (escalated to an agent, agent joined, ended by
 * the client…) in the same history as messages, as SenderType "System" with Kind "Event". The
 * chat showed each one as a black "فريق الدعم" bubble, as if an agent had written it. Now an
 * event is marked on the way in (REST detail, chat, older pages, hub) and shown as a timeline
 * line with a staff-facing text. Plain messages are left exactly as they were.
 */
describe('Client ticket chat: conversation events (BUG-4464)', () => {
  const at = '2026-12-27T10:00:00Z';
  const raw = (extra: Record<string, unknown>) => ({
    externalId: 'x', senderType: 'Client', senderName: 'عميل', body: 'نص', options: null, attachment: null, createdAt: at,
    ...extra,
  }) as any;

  describe('isChatEvent', () => {
    it('Kind "Event" (any casing) or an EventType is an event', () => {
      expect(isChatEvent({ kind: 'Event' })).toBeTrue();
      expect(isChatEvent({ kind: 'event' })).toBeTrue();
      expect(isChatEvent({ kind: null, eventType: 'AgentJoined' })).toBeTrue();
    });

    it('unchanged: Kind "Message", a missing kind (older API) and null are messages', () => {
      expect(isChatEvent({ kind: 'Message', eventType: null })).toBeFalse();
      expect(isChatEvent({})).toBeFalse();
      expect(isChatEvent({ eventType: '  ' })).toBeFalse();
      expect(isChatEvent(null)).toBeFalse();
    });
  });

  describe('ComplaintService mapping', () => {
    let service: ComplaintService;

    beforeEach(() => {
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
      service = TestBed.inject(ComplaintService);
    });

    it('a System event from the chat payload is marked with its type', () => {
      const m = service.mapClientChatMessage(raw({
        externalId: 'e1', senderType: 'System', senderName: 'System', body: 'أنهيت المحادثة',
        kind: 'Event', eventType: 'ConversationEndedByClient',
      }));
      expect(m.isEvent).toBeTrue();
      expect(m.eventType).toBe('ConversationEndedByClient');
      expect(m.content).toBe('أنهيت المحادثة');
    });

    it('unchanged: a plain message gets no event fields at all (same object shape as before)', () => {
      const client = service.mapClientChatMessage(raw({ kind: 'Message', eventType: null }));
      const agent = service.mapClientChatMessage(raw({ senderType: 'Agent' }));
      expect('isEvent' in client).toBeFalse();
      expect('eventType' in client).toBeFalse();
      expect(client.senderRole).toBe('client');
      expect(agent.senderRole).toBe('support');
      expect('isEvent' in agent).toBeFalse();
    });

    it('the ticket detail (GET client-tickets/{id}) marks events too', () => {
      const detail = {
        externalId: 't1', sessionNumber: 'CTK-1', subject: 's', department: 'd', status: 'Resolved', priority: 'Normal',
        clientName: 'عميل', assignedAgentName: null, lastMessagePreview: null, lastMessageAtUtc: null,
        relatedBookingId: null, closedAtUtc: null, statusHistory: [], createdAt: at,
        messages: [
          raw({ externalId: 'm1', kind: 'Message' }),
          raw({ externalId: 'e1', senderType: 'System', kind: 'Event', eventType: 'EscalatedToAgent' }),
        ],
      } as unknown as ClientTicketDetail;
      const [m1, e1] = service.mapClientTicketDetailToComplaint(detail).messages;
      expect(m1.isEvent).toBeUndefined();
      expect(e1.isEvent).toBeTrue();
      expect(e1.eventType).toBe('EscalatedToAgent');
    });

    it('the chat payload keeps the events in order between the messages', () => {
      const chat = {
        externalId: 'c1', currentSessionExternalId: 's1', clientLastReadAtUtc: null, agentLastReadAtUtc: null,
        sessions: [{
          externalId: 's1', sessionNumber: 'CTK-1', department: 'd', status: 'Assigned', currentHandler: 'Agent',
          assignedAgentName: 'أحمد', createdAt: at, closedAtUtc: null, hasMoreMessages: false,
          messages: [
            raw({ externalId: 'm1' }),
            raw({ externalId: 'e1', senderType: 'System', kind: 'Event', eventType: 'AgentJoined', body: 'انضم أحمد من فريق الدعم إلى المحادثة' }),
            raw({ externalId: 'm2', senderType: 'Agent' }),
          ],
        }],
      } as unknown as ClientChat;
      const messages = service.mapClientChatToComplaint(chat).messages;
      expect(messages.map(m => [m.id, !!m.isEvent])).toEqual([['m1', false], ['e1', true], ['m2', false]]);
    });
  });

  describe('ComplaintChatComponent', () => {
    let c: ComplaintChatComponent;
    let translate: TranslateService;
    const hub = {
      newMessage$: new Subject<NewMessageEvent>(), resynced$: new Subject(),
      typingIndicator$: new Subject(), participantOnline$: new Subject(), participantOffline$: new Subject(),
      sessionResolved$: new Subject(), agentReleased$: new Subject(),
      reconnecting: signal(false),
      sendTyping: jasmine.createSpy('sendTyping'),
      leaveChat: jasmine.createSpy('leaveChat').and.returnValue(Promise.resolve()),
      joinChat: jasmine.createSpy('joinChat').and.returnValue(Promise.resolve()),
      markSeen: jasmine.createSpy('markSeen'),
    };

    beforeEach(() => {
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
          provideHttpClient(), provideHttpClientTesting(),
          { provide: ClientSupportHubService, useValue: hub },
          { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success']) },
          { provide: PermissionService, useValue: { canWrite: () => true } },
          {
            provide: LoginService, useValue: {
              getUser: () => ({ userId: 'u1', fullName: 'موظف الدعم' }),
              permissions: signal<string[]>(['ClientTickets.View']),
              sidebar: signal<unknown[]>([]),
            },
          },
        ],
      });
      TestBed.overrideComponent(ComplaintChatComponent, { set: { template: '', imports: [] } });
      translate = TestBed.inject(TranslateService);
      translate.setTranslation('ar', {
        d3: { complaints: { chat: { events: { conversationEndedByClient: 'أنهى العميل المحادثة' } } } },
      });
      translate.use('ar');
      c = TestBed.createComponent(ComplaintChatComponent).componentInstance;
    });

    it('a known event reads to the agent, not to the client ("أنهيت المحادثة" → "أنهى العميل المحادثة")', () => {
      const text = c.displayEventText({
        id: 'e1', senderRole: 'support', senderName: 'System', content: 'أنهيت المحادثة', timestamp: '', createdAtUtc: at,
        isEvent: true, eventType: 'ConversationEndedByClient',
      });
      expect(text).toBe('أنهى العميل المحادثة');
    });

    it('an event that names the agent, or an unknown type, keeps the core text', () => {
      const base = { id: 'e', senderRole: 'support' as const, senderName: '', timestamp: '', createdAtUtc: at, isEvent: true };
      expect(c.displayEventText({ ...base, content: 'انضم أحمد من فريق الدعم إلى المحادثة', eventType: 'AgentJoined' }))
        .toBe('انضم أحمد من فريق الدعم إلى المحادثة');
      expect(c.displayEventText({ ...base, content: 'حدث جديد', eventType: 'SomethingNew' })).toBe('حدث جديد');
    });

    it('a live hub event lands in the open chat as an event; a hub message stays a message', () => {
      c.complaint = { id: 's1', chatExternalId: 'c1', messages: [] } as any;
      (c as any).onIncomingMessage({
        externalId: 'e1', chatExternalId: 'c1', senderType: 'System', senderName: 'System', body: 'تم تحويل محادثتك',
        optionsJson: null, attachment: null, createdAt: at, kind: 'Event', eventType: 'EscalatedToAgent',
      });
      (c as any).onIncomingMessage({
        externalId: 'm1', chatExternalId: 'c1', senderType: 'Client', senderName: 'عميل', body: 'مرحبًا',
        optionsJson: null, attachment: null, createdAt: at,
      });
      const [e1, m1] = c.complaint.messages;
      expect(e1.isEvent).toBeTrue();
      expect(e1.eventType).toBe('EscalatedToAgent');
      expect(m1.isEvent).toBeUndefined();
      expect(m1.senderRole).toBe('client');
    });
  });
});
