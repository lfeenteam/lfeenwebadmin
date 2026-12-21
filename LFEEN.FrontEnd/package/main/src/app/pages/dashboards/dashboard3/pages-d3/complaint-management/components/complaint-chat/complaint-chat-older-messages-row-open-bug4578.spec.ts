import { SimpleChange, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';
import { ComplaintChatComponent } from './complaint-chat.component';
import { ComplaintService } from '../../services/complaint.service';
import { ClientSupportHubService } from '../../../../services/client-support-hub.service';
import { LoginService } from '../../../../services/login/login.service';
import { PermissionService } from '../../../../services/permission.service';

/**
 * BUG-4578: a customer ticket opened by clicking its row (support / resolved tab) never loaded
 * the messages older than the latest 30. The parent shows the list row first (no
 * hasMoreMessages) and then its detail under the same id, and the chat read the flag only when
 * the id changed — so it stayed false and scrolling to the top sent no messages?before request.
 * Opening the same ticket from ?openTicket= worked, since the chat got it in one go.
 */
describe('Complaint chat: older messages when a ticket is opened from its row (BUG-4578)', () => {
  let service: jasmine.SpyObj<ComplaintService>;
  let olderPage: Subject<any>;
  let c: ComplaintChatComponent;
  let container: { scrollTop: number; scrollHeight: number };

  const msg = (id: string) => ({ id, content: id, senderRole: 'client' } as any);
  const latest30 = Array.from({ length: 30 }, (_, i) => msg(`m${i + 16}`));

  /** The list row: no messages yet and no hasMoreMessages. */
  const row = (id = 't1') => ({ id, chatExternalId: undefined, messages: [], resolved: true } as any);
  /** The detail the parent loads next, under the same id. */
  const detail = (id = 't1', extra: Record<string, unknown> = {}) =>
    ({ id, chatExternalId: undefined, messages: latest30, resolved: true, hasMoreMessages: true, ...extra } as any);

  const hub = {
    newMessage$: new Subject(), resynced$: new Subject(),
    typingIndicator$: new Subject(), participantOnline$: new Subject(), participantOffline$: new Subject(),
    sessionResolved$: new Subject(), agentReleased$: new Subject(),
    reconnecting: signal(false),
    sendTyping: jasmine.createSpy('sendTyping'),
    leaveChat: jasmine.createSpy('leaveChat').and.returnValue(Promise.resolve()),
    joinChat: jasmine.createSpy('joinChat').and.returnValue(Promise.resolve()),
    markSeen: jasmine.createSpy('markSeen'),
  };

  /** Mirrors the parent: hands the chat a new complaint object. */
  const parentSets = (next: any) => {
    const previous = c.complaint;
    c.complaint = next;
    c.ngOnChanges({ complaint: new SimpleChange(previous, next, previous === undefined) });
  };

  const scrollToTop = () => {
    container.scrollTop = 0;
    c.onMessagesScroll();
  };

  beforeEach(() => {
    olderPage = new Subject();
    service = jasmine.createSpyObj('ComplaintService', [
      'getClientTicketMessages', 'mapClientChatMessages', 'labelOptionReplies', 'mapClientChatMessage',
    ]);
    service.getClientTicketMessages.and.callFake(() => olderPage.asObservable());
    service.mapClientChatMessages.and.callFake((list: any[]) => list.map(m => msg(m.externalId)));
    service.labelOptionReplies.and.callFake((list: any[]) => list);

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: ComplaintService, useValue: service },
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
    TestBed.inject(TranslateService).use('ar');

    c = TestBed.createComponent(ComplaintChatComponent).componentInstance;
    container = { scrollTop: 0, scrollHeight: 3584 };
    (c as any).messagesContainer = { nativeElement: container };
  });

  it('the steps in the report: row, then its detail (same id) → scrolling up loads the older page', () => {
    parentSets(row());
    expect(c.hasMoreMessages()).toBeFalse();

    parentSets(detail());
    expect(c.hasMoreMessages()).toBeTrue();

    scrollToTop();
    expect(service.getClientTicketMessages).toHaveBeenCalledOnceWith('t1', 'm16');

    olderPage.next({ messages: Array.from({ length: 15 }, (_, i) => ({ externalId: `m${i + 1}` })), hasMore: false });
    olderPage.complete();

    expect(c.complaint.messages.length).toBe(45);
    expect(c.complaint.messages[0].id).toBe('m1');
    expect(c.hasMoreMessages()).toBeFalse();

    scrollToTop();
    expect(service.getClientTicketMessages).toHaveBeenCalledTimes(1);
  });

  it('unchanged: a detail that has no older messages sends no request', () => {
    parentSets(row());
    parentSets(detail('t1', { hasMoreMessages: false }));
    scrollToTop();
    expect(service.getClientTicketMessages).not.toHaveBeenCalled();
  });

  it('unchanged: opening from ?openTicket= (one complaint, already with the flag) still loads older', () => {
    parentSets(detail());
    scrollToTop();
    expect(service.getClientTicketMessages).toHaveBeenCalledOnceWith('t1', 'm16');
  });

  it('unchanged: switching to another ticket takes that ticket\'s flag', () => {
    parentSets(detail('t1'));
    parentSets(detail('t2', { hasMoreMessages: false }));
    expect(c.hasMoreMessages()).toBeFalse();
    parentSets(detail('t3'));
    expect(c.hasMoreMessages()).toBeTrue();
  });

  it('a fresh read of the same ticket (e.g. after a claim) brings back its latest page → older loads again', () => {
    parentSets(detail());
    scrollToTop();
    olderPage.next({ messages: [{ externalId: 'm15' }], hasMore: false });
    olderPage.complete();
    expect(c.hasMoreMessages()).toBeFalse();

    olderPage = new Subject();
    parentSets(detail());
    expect(c.complaint.messages.length).toBe(30);
    expect(c.hasMoreMessages()).toBeTrue();
  });

  it('a page that arrives after the parent replaced the thread is dropped, not stitched on', () => {
    parentSets(detail());
    scrollToTop();

    const refreshed = Array.from({ length: 30 }, (_, i) => msg(`n${i}`));
    parentSets(detail('t1', { messages: refreshed }));

    olderPage.next({ messages: [{ externalId: 'm15' }], hasMore: false });
    olderPage.complete();

    expect(c.complaint.messages).toBe(refreshed);
    expect(c.hasMoreMessages()).toBeTrue();
  });
});
