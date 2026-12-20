import { SimpleChange, signal } from '@angular/core';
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
 * BUG-4473: a customer ticket closed in another tab (or by the client) while its chat is open
 * here. Replying: the claim passes, then POST messages answers 422 TICKET_CLOSED — the chat
 * showed the generic error toast and kept the composer and the close button. Now it shows the
 * API's reason and asks the parent to reload the ticket (which then reads as closed).
 */
describe('Complaint chat: replying to a ticket closed elsewhere (BUG-4473)', () => {
  const CLOSED_MSG = 'التذكرة مغلقة ولا يمكن الرد عليها';

  let service: jasmine.SpyObj<ComplaintService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let sendResponse: Subject<any>;
  let claimResponse: Subject<any>;
  let statusResponse: Subject<any>;
  let reloads: string[];
  let c: ComplaintChatComponent;

  const ticket = (id: string, extra: Record<string, unknown> = {}) => ({
    id, chatExternalId: `chat-${id}`, messages: [], assignedAdminName: 'موظف الدعم', resolved: false, ...extra,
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

  const ticketClosed = () => new HttpErrorResponse({
    status: 422, error: { errorCode: 'TICKET_CLOSED', message: CLOSED_MSG },
  });

  /** Mirrors what the parent does on (claimConflict): hands the chat a freshly read ticket. */
  const parentReloadsAs = (next: any) => {
    const previous = c.complaint;
    c.complaint = next;
    c.ngOnChanges({ complaint: new SimpleChange(previous, next, false) });
  };

  const send = (text: string) => {
    c.messageText = text;
    c.send();
    flushMicrotasks();
  };

  beforeEach(() => {
    sendResponse = new Subject();
    claimResponse = new Subject();
    statusResponse = new Subject();
    service = jasmine.createSpyObj('ComplaintService', [
      'sendClientTicketMessage', 'claimClientTicket', 'isAssignConflict', 'assignErrorMessage',
      'updateClientTicketStatus', 'mapClientChatMessage', 'labelOptionReplies',
    ]);
    service.sendClientTicketMessage.and.callFake(() => sendResponse.asObservable());
    service.claimClientTicket.and.callFake(() => claimResponse.asObservable());
    service.updateClientTicketStatus.and.callFake(() => statusResponse.asObservable());
    service.isAssignConflict.and.returnValue(false);
    // Same as the real helper: the body's `message`, or null.
    service.assignErrorMessage.and.callFake((err: any) =>
      typeof err?.error?.message === 'string' && err.error.message.trim() ? err.error.message : null);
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
    reloads = [];
    c.claimConflict.subscribe((id: string) => reloads.push(id));
  });

  it('the steps in the report: claim passes, send → 422 TICKET_CLOSED → API reason, one reload, text kept', fakeAsync(() => {
    c.complaint = ticket('t1', { assignedAdminName: null });
    c.messageText = 'شكرًا لتواصلك';
    c.send();
    claimResponse.next(undefined);
    claimResponse.complete();
    flushMicrotasks();
    expect(service.sendClientTicketMessage).toHaveBeenCalledOnceWith('t1', 'شكرًا لتواصلك');

    sendResponse.error(ticketClosed());

    expect(toastr.error).toHaveBeenCalledOnceWith(CLOSED_MSG);
    expect(toastr.error).not.toHaveBeenCalledWith('d3.toast.errorOp');
    expect(reloads).toEqual(['t1']);
    expect(c.messageText).toBe('شكرًا لتواصلك');
    expect(c.sending()).toBeFalse();
  }));

  it('after the reload reads the ticket as closed, the chat is read-only (no composer, no close)', fakeAsync(() => {
    send('شكرًا لتواصلك');
    sendResponse.error(ticketClosed());
    parentReloadsAs(ticket('t1', { resolved: true }));

    expect(c.readOnly).toBeTrue();
    c.onResolve();
    expect(c.showCloseDialog()).toBeFalse();
    c.messageText = 'محاولة ثانية';
    c.send();
    flushMicrotasks();
    expect(service.sendClientTicketMessage).toHaveBeenCalledTimes(1);
  }));

  it('422 without a message → the generic text, still reloads', fakeAsync(() => {
    send('رد');
    sendResponse.error(new HttpErrorResponse({ status: 422, error: { errorCode: 'TICKET_CLOSED' } }));

    expect(toastr.error).toHaveBeenCalledOnceWith('d3.toast.errorOp');
    expect(reloads).toEqual(['t1']);
  }));

  for (const status of [400, 404, 409]) {
    it(`${status} (ticket changed elsewhere) → API reason and a reload, like the host ticket page`, fakeAsync(() => {
      send('رد');
      sendResponse.error(new HttpErrorResponse({ status, error: { message: 'سبب من الخادم' } }));

      expect(toastr.error).toHaveBeenCalledOnceWith('سبب من الخادم');
      expect(reloads).toEqual(['t1']);
    }));
  }

  it('unchanged: a 500 keeps the generic toast and does not reload', fakeAsync(() => {
    send('رد');
    sendResponse.error(new HttpErrorResponse({ status: 500, error: { message: 'Internal details' } }));

    expect(toastr.error).toHaveBeenCalledOnceWith('d3.toast.errorOp');
    expect(reloads).toEqual([]);
    expect(c.messageText).toBe('رد');
  }));

  it('unchanged: a network failure (status 0) keeps the generic toast and does not reload', fakeAsync(() => {
    send('رد');
    sendResponse.error(new HttpErrorResponse({ status: 0 }));

    expect(toastr.error).toHaveBeenCalledOnceWith('d3.toast.errorOp');
    expect(reloads).toEqual([]);
  }));

  it('unchanged: the too-long rejection keeps its own message and does not reload', fakeAsync(() => {
    send('رد');
    sendResponse.error(new HttpErrorResponse({
      status: 400, error: { errorCode: 'SUPPORT_CHAT_MESSAGE_TOO_LONG', message: 'too long' },
    }));

    expect(toastr.error).toHaveBeenCalledOnceWith('d3.complaints.chat.tooLong');
    expect(reloads).toEqual([]);
  }));

  it('the agent opened another ticket meanwhile → the reload is still for the ticket that refused', fakeAsync(() => {
    send('رد');
    c.complaint = ticket('t2');
    c.messageText = 'رد على العميل الآخر';
    sendResponse.error(ticketClosed());

    expect(reloads).toEqual(['t1']);
    expect(c.messageText).toBe('رد على العميل الآخر');
  }));

  describe('closing a ticket that was already closed elsewhere', () => {
    const openDialogAndConfirm = () => {
      c.onResolve();
      c.closeNote = 'تم الحل';
      c.confirmClose();
      flushMicrotasks();
    };

    it('422 → the API reason in the dialog and a reload; once it reads closed, the dialog goes and the reason stays as a toast', fakeAsync(() => {
      openDialogAndConfirm();
      statusResponse.error(ticketClosed());

      expect(c.closeError()).toBe(CLOSED_MSG);
      expect(reloads).toEqual(['t1']);
      expect(c.closingTicket()).toBeFalse();

      parentReloadsAs(ticket('t1', { resolved: true }));

      expect(c.showCloseDialog()).toBeFalse();
      expect(c.closeError()).toBeNull();
      expect(c.closeNote).toBe('');
      expect(toastr.error).toHaveBeenCalledOnceWith(CLOSED_MSG);
    }));

    it('the reload shows the ticket still open (refused for another reason) → the dialog stays with the reason', fakeAsync(() => {
      openDialogAndConfirm();
      statusResponse.error(new HttpErrorResponse({ status: 400, error: { message: 'سبب آخر' } }));
      parentReloadsAs(ticket('t1'));

      expect(c.showCloseDialog()).toBeTrue();
      expect(c.closeError()).toBe('سبب آخر');
      expect(c.closeNote).toBe('تم الحل');
      expect(toastr.error).not.toHaveBeenCalled();
    }));

    it('unchanged: a 500 keeps the generic text in the dialog and does not reload', fakeAsync(() => {
      openDialogAndConfirm();
      statusResponse.error(new HttpErrorResponse({ status: 500 }));

      expect(c.closeError()).toBe('d3.toast.errorOp');
      expect(reloads).toEqual([]);
      expect(c.showCloseDialog()).toBeTrue();
    }));

    it('unchanged: a successful close emits resolve and closes the dialog, no reload', fakeAsync(() => {
      const resolved = jasmine.createSpy('resolve');
      c.resolve.subscribe(resolved);
      openDialogAndConfirm();
      statusResponse.next(undefined);
      statusResponse.complete();

      expect(resolved).toHaveBeenCalledTimes(1);
      expect(c.showCloseDialog()).toBeFalse();
      expect(reloads).toEqual([]);
    }));
  });

  it('unchanged: switching to another ticket that is closed does not touch toasts', () => {
    parentReloadsAs(ticket('t2', { resolved: true }));
    expect(toastr.error).not.toHaveBeenCalled();
  });
});
