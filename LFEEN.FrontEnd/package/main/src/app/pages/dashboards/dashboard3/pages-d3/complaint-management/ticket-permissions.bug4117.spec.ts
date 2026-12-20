import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { WritableSignal, signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subject, of } from 'rxjs';

import { HostComplaintDetailComponent } from './components/host-complaint-detail/host-complaint-detail.component';
import { ComplaintChatComponent } from './components/complaint-chat/complaint-chat.component';
import { ComplaintService } from './services/complaint.service';
import { TicketDetail, ticketActions } from './interfaces/complaint.model';
import { ClientSupportHubService } from '../../services/client-support-hub.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { LoginService } from '../../services/login/login.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const toastr = { success: () => {}, error: () => {}, warning: () => {}, info: () => {} };
const USER = { userId: 'u1', fullName: 'موظف الدعم' };

/**
 * BUG-4117: the ticket pages gated reply / close / assign on "any write permission of any
 * complaints module" (and the list missed MerchantTickets entirely). A host support agent with
 * every MerchantTickets permission got a read-only page, while ClientTickets.Claim or
 * Complaints.Manage showed buttons the API refuses with 403. Each button now follows the exact
 * permission its API checks, in the ticket's own module.
 */
describe('Ticket action permissions (BUG-4117)', () => {
  describe('ticketActions', () => {
    it('host ticket: MerchantTickets.* only, one permission per action', () => {
      expect(ticketActions(['MerchantTickets.View', 'MerchantTickets.Reply', 'MerchantTickets.Update', 'MerchantTickets.Assign'], 'host'))
        .toEqual({ reply: true, update: true, assign: true, claim: false });
      expect(ticketActions(['MerchantTickets.View'], 'host'))
        .toEqual({ reply: false, update: false, assign: false, claim: false });
      expect(ticketActions(['merchanttickets.reply'], 'host').update).toBeFalse();
      // The report's second role: nothing on a host ticket.
      expect(ticketActions(['MerchantTickets.View', 'ClientTickets.View', 'ClientTickets.Claim'], 'host'))
        .toEqual({ reply: false, update: false, assign: false, claim: false });
      expect(ticketActions(['Complaints.Manage', 'ClientTickets.Reply', 'ClientTickets.Update'], 'host').reply).toBeFalse();
      // Older names of the module still count.
      expect(ticketActions(['HostTickets.Reply', 'Tickets.Update'], 'host')).toEqual(jasmine.objectContaining({ reply: true, update: true }));
    });

    it('client ticket: ClientTickets.* only', () => {
      expect(ticketActions(['ClientTickets.View', 'ClientTickets.Assign'], 'customer'))
        .toEqual({ reply: false, update: false, assign: true, claim: false });
      expect(ticketActions(['ClientTickets.Reply', 'ClientTickets.Claim'], 'customer'))
        .toEqual({ reply: true, update: false, assign: false, claim: true });
      expect(ticketActions(['Complaints.Manage', 'MerchantTickets.Reply', 'MerchantTickets.Update'], 'customer'))
        .toEqual({ reply: false, update: false, assign: false, claim: false });
      expect(ticketActions(null, 'customer').reply).toBeFalse();
    });
  });

  describe('host ticket page', () => {
    let fixture: ComponentFixture<HostComplaintDetailComponent>;
    let service: any;

    const openTicket = (): TicketDetail => ({
      externalId: 'a373d924-ea2c-46f7-9df7-68b06ba7919d', ticketNumber: 'TK-20260914-8258', subject: 'مشكلة في الحجز',
      status: 'WaitingMerchant', statusName: 'WaitingMerchant', priority: 'Medium', department: 'Support',
      assignedAdminUserId: null, assignedAdminName: null,
      createdByType: 'Merchant', createdByUserId: 'm1', closedAtUtc: null,
      initialMessage: {
        externalId: 'msg0', body: 'السلام عليكم', senderType: 'Merchant', senderTypeName: 'Merchant',
        senderName: 'هوست', createdAt: '2026-12-12T10:00:00Z',
      },
      messages: [], statusHistory: [],
    } as unknown as TicketDetail);

    function setup(permissions: string[]) {
      service = {
        closeDialogTrigger: signal(0),
        detailReadOnly: signal(false),
        getTicketById: () => of(openTicket()),
        mapTicketStatus: () => 'in_progress',
        assignErrorMessage: () => null,
        assignTicket: jasmine.createSpy('assignTicket').and.returnValue(of(void 0)),
        sendTicketReply: jasmine.createSpy('sendTicketReply').and.returnValue(of({ reply: null })),
        updateTicketStatus: jasmine.createSpy('updateTicketStatus').and.returnValue(new Subject()),
      };
      TestBed.configureTestingModule({
        imports: [HostComplaintDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          provideNoopAnimations(),
          {
            provide: ActivatedRoute,
            useValue: {
              paramMap: of(convertToParamMap({ id: 'a373d924-ea2c-46f7-9df7-68b06ba7919d' })),
              queryParamMap: of(convertToParamMap({})),
              snapshot: { queryParamMap: convertToParamMap({}) },
            },
          },
          { provide: ComplaintService, useValue: service },
          { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
          { provide: LoginService, useValue: { permissions: signal(permissions), sidebar: signal([]), getUser: () => USER } },
          { provide: ToastrService, useValue: toastr },
        ],
      });
      fixture = TestBed.createComponent(HostComplaintDetailComponent);
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('MerchantTickets.View + Reply + Update + Assign: reply and «إغلاق وحل الشكوى» show', () => {
      const el = setup(['MerchantTickets.View', 'MerchantTickets.Reply', 'MerchantTickets.Update', 'MerchantTickets.Assign', 'Complaints.View']);
      expect(el.querySelector('.reply-section')).not.toBeNull();
      expect(el.querySelector('.resolve-btn')).not.toBeNull();
      expect(service.detailReadOnly()).toBeFalse();
    });

    it('MerchantTickets.View + ClientTickets.View + Claim: read-only — no reply, no close', () => {
      const el = setup(['MerchantTickets.View', 'ClientTickets.View', 'ClientTickets.Claim']);
      expect(el.querySelector('.reply-section')).toBeNull();
      expect(el.querySelector('.resolve-btn')).toBeNull();
      expect(el.querySelector('.notice-bar')).toBeNull();
      expect(service.detailReadOnly()).toBeTrue();
    });

    it('Complaints.Manage (employee complaints) opens nothing on a host ticket', () => {
      const el = setup(['MerchantTickets.View', 'Complaints.Manage']);
      expect(el.querySelector('.reply-section')).toBeNull();
      expect(el.querySelector('.resolve-btn')).toBeNull();
    });

    it('unchanged: MerchantTickets.View only stays read-only', () => {
      const el = setup(['MerchantTickets.View']);
      expect(el.querySelector('.reply-section')).toBeNull();
      expect(el.querySelector('.resolve-btn')).toBeNull();
    });

    it('Reply only: the reply shows, the close doesn\'t, and the reply goes without an assignment', fakeAsync(() => {
      const el = setup(['MerchantTickets.View', 'MerchantTickets.Reply']);
      expect(el.querySelector('.reply-section')).not.toBeNull();
      expect(el.querySelector('.resolve-btn')).toBeNull();
      expect(service.detailReadOnly()).toBeTrue();

      const c = fixture.componentInstance;
      c.replyText = 'تم استلام شكواك';
      c.sendReply();
      flushMicrotasks();
      expect(service.assignTicket).not.toHaveBeenCalled();
      expect(service.sendTicketReply).toHaveBeenCalledTimes(1);
    }));

    it('unchanged: Reply + Assign still assigns an unassigned ticket to the replier first', fakeAsync(() => {
      setup(['MerchantTickets.View', 'MerchantTickets.Reply', 'MerchantTickets.Assign']);
      const c = fixture.componentInstance;
      c.replyText = 'تم استلام شكواك';
      c.sendReply();
      flushMicrotasks();
      expect(service.assignTicket).toHaveBeenCalledOnceWith('a373d924-ea2c-46f7-9df7-68b06ba7919d', 'u1');
      expect(service.sendTicketReply).toHaveBeenCalledTimes(1);
    }));

    it('Update only: the close shows and sends the status by name (Closed)', () => {
      const el = setup(['MerchantTickets.View', 'MerchantTickets.Update']);
      expect(el.querySelector('.reply-section')).toBeNull();
      expect(el.querySelector('.resolve-btn')).not.toBeNull();

      const c = fixture.componentInstance;
      c.openCloseDialog();
      expect(c.showCloseDialog()).toBeTrue();
      c.confirmClose();
      expect(service.updateTicketStatus).toHaveBeenCalledOnceWith('a373d924-ea2c-46f7-9df7-68b06ba7919d', 'Closed', undefined);
    });

    it('without Update the header\'s close trigger opens nothing', () => {
      setup(['MerchantTickets.View', 'MerchantTickets.Reply']);
      const c = fixture.componentInstance;
      c.openCloseDialog();
      expect(c.showCloseDialog()).toBeFalse();
      c.confirmClose();
      expect(service.updateTicketStatus).not.toHaveBeenCalled();
    });
  });

  describe('client ticket chat', () => {
    let perms: WritableSignal<string[]>;
    let service: jasmine.SpyObj<ComplaintService>;
    let c: ComplaintChatComponent;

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

    const ticket = (assignedAdminName: string | null) => ({
      id: 'CTK-1', chatExternalId: 'chat-1', messages: [], assignedAdminName, resolved: false,
    } as any);

    beforeEach(() => {
      perms = signal<string[]>([]);
      service = jasmine.createSpyObj('ComplaintService', [
        'sendClientTicketMessage', 'claimClientTicket', 'isAssignConflict', 'assignErrorMessage',
        'updateClientTicketStatus', 'mapClientChatMessage', 'labelOptionReplies',
      ]);
      service.sendClientTicketMessage.and.returnValue(new Subject<any>().asObservable());
      service.claimClientTicket.and.returnValue(of(void 0));
      service.updateClientTicketStatus.and.returnValue(new Subject<void>().asObservable());
      service.isAssignConflict.and.returnValue(false);
      service.labelOptionReplies.and.callFake((list: any[]) => list);

      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
          { provide: ComplaintService, useValue: service },
          { provide: ClientSupportHubService, useValue: hub },
          { provide: ToastrService, useValue: toastr },
          { provide: LoginService, useValue: { getUser: () => USER, permissions: perms, sidebar: signal<unknown[]>([]) } },
        ],
      });
      TestBed.overrideComponent(ComplaintChatComponent, { set: { template: '', imports: [] } });
      TestBed.inject(TranslateService).use('ar');
      c = TestBed.createComponent(ComplaintChatComponent).componentInstance;
      c.complaint = ticket('موظف آخر');
    });

    it('View + Assign (role «تيست1» minus Reply/Update): no reply, no close', () => {
      perms.set(['ClientTickets.View', 'ClientTickets.Assign']);
      expect(c.canReply()).toBeFalse();
      expect(c.canClose()).toBeFalse();
      c.onResolve();
      expect(c.showCloseDialog()).toBeFalse();
      c.messageText = 'مرحبًا';
      c.send();
      expect(service.sendClientTicketMessage).not.toHaveBeenCalled();
    });

    it('Complaints.Manage + ClientTickets.View: no reply, no close', () => {
      perms.set(['ClientTickets.View', 'Complaints.Manage']);
      expect(c.canReply()).toBeFalse();
      expect(c.canClose()).toBeFalse();
    });

    it('MerchantTickets write permissions open nothing on a client ticket', () => {
      perms.set(['ClientTickets.View', 'MerchantTickets.Reply', 'MerchantTickets.Update']);
      expect(c.canReply()).toBeFalse();
      expect(c.canClose()).toBeFalse();
    });

    it('Update without Claim closes an unassigned ticket without claiming it', fakeAsync(() => {
      perms.set(['ClientTickets.View', 'ClientTickets.Update']);
      c.complaint = ticket(null);
      expect(c.canClose()).toBeTrue();
      c.onResolve();
      expect(c.showCloseDialog()).toBeTrue();
      c.confirmClose();
      flushMicrotasks();
      expect(service.claimClientTicket).not.toHaveBeenCalled();
      expect(service.updateClientTicketStatus).toHaveBeenCalledOnceWith('CTK-1', 'ClosedByAdmin', undefined);
    }));

    it('unchanged: Update + Claim still claims an unassigned ticket before closing it', fakeAsync(() => {
      perms.set(['ClientTickets.View', 'ClientTickets.Update', 'ClientTickets.Claim']);
      c.complaint = ticket(null);
      c.confirmClose();
      flushMicrotasks();
      expect(service.claimClientTicket).toHaveBeenCalledOnceWith('CTK-1');
      expect(service.updateClientTicketStatus).toHaveBeenCalledTimes(1);
    }));

    it('Reply without Claim: replies on a ticket an agent holds, but not on one still unassigned', fakeAsync(() => {
      perms.set(['ClientTickets.View', 'ClientTickets.Reply']);
      expect(c.replyNeedsAssignee).toBeFalse();
      c.messageText = 'مرحبًا';
      c.send();
      flushMicrotasks();
      expect(service.claimClientTicket).not.toHaveBeenCalled();
      expect(service.sendClientTicketMessage).toHaveBeenCalledOnceWith('CTK-1', 'مرحبًا');

      service.sendClientTicketMessage.calls.reset();
      c.complaint = ticket(null);
      expect(c.replyNeedsAssignee).toBeTrue();
      c.messageText = 'مرحبًا';
      c.send();
      flushMicrotasks();
      expect(service.sendClientTicketMessage).not.toHaveBeenCalled();
    }));

    it('unchanged: Reply + Claim claims an unassigned ticket, then replies', fakeAsync(() => {
      perms.set(['ClientTickets.View', 'ClientTickets.Reply', 'ClientTickets.Claim']);
      c.complaint = ticket(null);
      expect(c.replyNeedsAssignee).toBeFalse();
      c.messageText = 'مرحبًا';
      c.send();
      flushMicrotasks();
      expect(service.claimClientTicket).toHaveBeenCalledOnceWith('CTK-1');
      expect(service.sendClientTicketMessage).toHaveBeenCalledOnceWith('CTK-1', 'مرحبًا');
    }));
  });
});
