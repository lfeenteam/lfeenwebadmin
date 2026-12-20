import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';
import { ComplaintChatComponent } from './complaint-chat.component';
import { ComplaintService } from '../../services/complaint.service';
import { ClientSupportHubService } from '../../../../services/client-support-hub.service';
import { LoginService } from '../../../../services/login/login.service';
import { PermissionService } from '../../../../services/permission.service';

/**
 * BUG-4336: the composer stays editable while a reply is being sent. When the send failed,
 * the failed reply was written back over the composer — wiping whatever the agent typed while
 * waiting. And Enter/the button were silently ignored during the send while looking active.
 */
describe('Complaint chat: a failed reply keeps what the agent typed meanwhile (BUG-4336)', () => {
  let service: jasmine.SpyObj<ComplaintService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let sendResponse: Subject<any>;
  let claimResponse: Subject<any>;
  let c: ComplaintChatComponent;

  const ticket = (id: string, assignedAdminName: string | null = 'موظف الدعم') => ({
    id, chatExternalId: `chat-${id}`, messages: [], assignedAdminName, resolved: false,
  } as any);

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

  const serverError = () => new HttpErrorResponse({ status: 500 });

  /** Agent types `text` and presses Enter. */
  const typeAndEnter = (text: string) => {
    c.messageText = text;
    const event = new KeyboardEvent('keydown', { key: 'Enter' });
    c.onKeydown(event);
  };

  beforeEach(() => {
    sendResponse = new Subject();
    claimResponse = new Subject();
    service = jasmine.createSpyObj('ComplaintService', [
      'sendClientTicketMessage', 'claimClientTicket', 'isAssignConflict', 'assignErrorMessage',
      'mapClientChatMessage', 'labelOptionReplies',
    ]);
    service.sendClientTicketMessage.and.callFake(() => sendResponse.asObservable());
    service.claimClientTicket.and.callFake(() => claimResponse.asObservable());
    service.isAssignConflict.and.returnValue(true);
    service.assignErrorMessage.and.returnValue('التذكرة مسندة إلى موظف آخر');
    service.mapClientChatMessage.and.callFake((m: any) => ({ id: m.externalId, content: m.body } as any));
    service.labelOptionReplies.and.callFake((list: any[]) => list);
    toastr = jasmine.createSpyObj('ToastrService', ['error', 'success']);

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: ComplaintService, useValue: service },
        { provide: ClientSupportHubService, useValue: hub },
        { provide: ToastrService, useValue: toastr },
        { provide: PermissionService, useValue: { canWrite: () => true } },
        {
          provide: LoginService, useValue: {
            getUser: () => ({ userId: 'u1', fullName: 'موظف الدعم' }),
            // BUG-4117: reply / close / claim each need their own ClientTickets permission.
            permissions: signal<string[]>(['ClientTickets.View', 'ClientTickets.Reply', 'ClientTickets.Update', 'ClientTickets.Claim']),
            sidebar: signal<unknown[]>([]),
          },
        },
      ],
    });
    TestBed.overrideComponent(ComplaintChatComponent, { set: { template: '', imports: [] } });
    TestBed.inject(TranslateService).use('ar');

    c = TestBed.createComponent(ComplaintChatComponent).componentInstance;
    c.complaint = ticket('t1');
  });

  it('the steps in the report: send fails with 500 → both texts are in the composer, nothing is lost', fakeAsync(() => {
    typeAndEnter('الرد الأول');
    flushMicrotasks();
    expect(service.sendClientTicketMessage).toHaveBeenCalledOnceWith('t1', 'الرد الأول');
    expect(c.messageText).toBe('');

    // Typed while the request is still pending, then Enter → ignored (a send is in flight).
    typeAndEnter('رسالة ثانية أكتبها أثناء الانتظار');
    expect(service.sendClientTicketMessage).toHaveBeenCalledTimes(1);
    expect(c.messageText).toBe('رسالة ثانية أكتبها أثناء الانتظار');

    sendResponse.error(serverError());

    expect(c.messageText).toBe('الرد الأول رسالة ثانية أكتبها أثناء الانتظار');
    expect(c.sending()).toBeFalse();
    expect(toastr.error).toHaveBeenCalledOnceWith('d3.toast.errorOp');
  }));

  it('unchanged: send fails and nothing was typed meanwhile → the failed reply comes back as it was', fakeAsync(() => {
    typeAndEnter('الرد الأول');
    flushMicrotasks();
    sendResponse.error(serverError());

    expect(c.messageText).toBe('الرد الأول');
  }));

  it('only spaces typed meanwhile count as empty → the failed reply comes back alone', fakeAsync(() => {
    typeAndEnter('الرد الأول');
    flushMicrotasks();
    c.messageText = '   ';
    sendResponse.error(serverError());

    expect(c.messageText).toBe('الرد الأول');
  }));

  it('unchanged: the API too-long rejection keeps its own message and the text', fakeAsync(() => {
    typeAndEnter('الرد الأول');
    flushMicrotasks();
    c.messageText = 'إضافة';
    sendResponse.error(new HttpErrorResponse({ status: 400, error: { errorCode: 'SUPPORT_CHAT_MESSAGE_TOO_LONG' } }));

    expect(c.messageText).toBe('الرد الأول إضافة');
    expect(toastr.error).toHaveBeenCalledOnceWith('d3.complaints.chat.tooLong');
  }));

  it('claim conflict (another agent took the ticket) → the same merge, and the API reason shows', fakeAsync(() => {
    c.complaint = ticket('t1', null);
    typeAndEnter('الرد الأول');
    c.messageText = 'رسالة ثانية';
    claimResponse.error(new HttpErrorResponse({ status: 409 }));
    flushMicrotasks();

    expect(service.sendClientTicketMessage).not.toHaveBeenCalled();
    expect(c.messageText).toBe('الرد الأول رسالة ثانية');
    expect(c.sending()).toBeFalse();
    expect(toastr.error).toHaveBeenCalledOnceWith('التذكرة مسندة إلى موظف آخر');
  }));

  it('the agent opened another ticket before the failure → nothing goes into that ticket\'s composer', fakeAsync(() => {
    typeAndEnter('الرد الأول');
    flushMicrotasks();
    c.complaint = ticket('t2');
    c.messageText = 'رد على العميل الآخر';
    sendResponse.error(serverError());

    expect(c.messageText).toBe('رد على العميل الآخر');
    expect(toastr.error).toHaveBeenCalledOnceWith('d3.toast.errorOp');
  }));

  it('unchanged: a successful send keeps what was typed meanwhile and adds the reply to the thread', fakeAsync(() => {
    typeAndEnter('الرد الأول');
    flushMicrotasks();
    c.messageText = 'رسالة ثانية';
    sendResponse.next({ externalId: 'm1', body: 'الرد الأول', senderName: 'موظف الدعم' });
    sendResponse.complete();

    expect(c.messageText).toBe('رسالة ثانية');
    expect(c.complaint.messages.map((m: any) => m.id)).toEqual(['m1']);
    expect(c.sending()).toBeFalse();
    expect(c.canSend).toBeTrue();
  }));

  it('while a reply is in flight the send button is disabled (canSend false), and enabled again after', fakeAsync(() => {
    typeAndEnter('الرد الأول');
    flushMicrotasks();
    c.messageText = 'رسالة ثانية';

    expect(c.sending()).toBeTrue();
    expect(c.canSend).toBeFalse();

    sendResponse.error(serverError());
    expect(c.canSend).toBeTrue();
  }));

  it('unchanged: an empty composer can\'t be sent', () => {
    c.messageText = '  ';
    expect(c.canSend).toBeFalse();
  });
});
