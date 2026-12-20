import { TestBed } from '@angular/core/testing';
import { WritableSignal, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';

import { ComplaintsTableComponent } from './components/complaints-table/complaints-table.component';
import { ChatLoadState, ComplaintChatComponent } from './components/complaint-chat/complaint-chat.component';
import { ComplaintService } from './services/complaint.service';
import { Complaint, canOpenTicketType } from './interfaces/complaint.model';
import { LoginService } from '../../services/login/login.service';
import { PermissionService } from '../../services/permission.service';
import { ClientSupportHubService } from '../../services/client-support-hub.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const toastr = { success: () => {}, error: () => {}, warning: () => {}, info: () => {} };
const resolvedRow = (type: Complaint['type'], id = 't-' + type) => ({
  id, ticketId: type === 'customer' ? 'CTK-20261209-2014' : 'TK-20260914-8258', type,
  clientName: 'عميل', clientInitials: 'ع', clientCode: '-', status: 'resolved', resolved: true,
  messages: [], subject: 'موضوع', resolvedOutcome: 'resolvedByAgent', replyDate: '-', replyDateEn: '-',
  date: '-', dateEn: '-',
}) as unknown as Complaint;

/**
 * BUG-4459: the resolved tab («تم الحل») only needs TicketsOverview.View, but opening a client
 * ticket needs ClientTickets.View and a host one MerchantTickets.View. A client ticket the admin
 * couldn't read opened a drawer saying «لا توجد رسائل بعد» under a generic error toast.
 */
describe('Resolved tab: opening a ticket the admin cannot read (BUG-4459)', () => {
  describe('canOpenTicketType', () => {
    const client = (perms: string[] | null) => canOpenTicketType(perms, 'customer');
    const host = (perms: string[] | null) => canOpenTicketType(perms, 'host');

    it('TicketsOverview.View only: neither type opens', () => {
      expect(client(['TicketsOverview.View'])).toBeFalse();
      expect(host(['TicketsOverview.View'])).toBeFalse();
    });

    it('each type follows its own view permission (any case, older host names too)', () => {
      expect(client(['TicketsOverview.View', 'ClientTickets.View'])).toBeTrue();
      expect(host(['TicketsOverview.View', 'ClientTickets.View'])).toBeFalse();
      expect(host(['TicketsOverview.View', 'MerchantTickets.View'])).toBeTrue();
      expect(client(['TicketsOverview.View', 'MerchantTickets.View'])).toBeFalse();
      expect(host(['ticketsoverview.view', 'hosttickets.view'])).toBeTrue();
      expect(host(['TicketsOverview.View', 'Tickets.View'])).toBeTrue();
      expect(client(['clienttickets.viewallratings', 'TicketsOverview.View'])).toBeTrue();
    });

    it('a write permission alone does not open (the read is still refused)', () => {
      expect(client(['TicketsOverview.View', 'ClientTickets.Reply'])).toBeFalse();
      expect(host(['TicketsOverview.View', 'MerchantTickets.Assign'])).toBeFalse();
    });

    it('unchanged: no complaints module known (sidebar-key access) keeps both open', () => {
      expect(client([])).toBeTrue();
      expect(host(null)).toBeTrue();
      expect(client(['Bookings.View'])).toBeTrue();
    });
  });

  describe('complaints table (resolved rows)', () => {
    let perms: WritableSignal<string[]>;
    let fixture: ReturnType<typeof TestBed.createComponent<ComplaintsTableComponent>>;
    let cmp: ComplaintsTableComponent;

    beforeEach(() => {
      perms = signal<string[]>([]);
      TestBed.configureTestingModule({
        imports: [ComplaintsTableComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          provideNoopAnimations(),
          { provide: ComplaintService, useValue: {} },
          { provide: LoginService, useValue: { permissions: perms, sidebar: signal([]), getUser: () => null } },
          { provide: ToastrService, useValue: toastr },
        ],
      });
      fixture = TestBed.createComponent(ComplaintsTableComponent);
      cmp = fixture.componentInstance;
      cmp.activeTab = 'resolved';
      cmp.complaints = [resolvedRow('host'), resolvedRow('customer')];
    });

    const arrows = () =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.resolved-row .row-action-btn'));

    it('TicketsOverview.View only: both arrows disabled with a no-permission hint, clicks emit nothing', () => {
      perms.set(['TicketsOverview.View']);
      fixture.detectChanges();
      const rowSelect = spyOn(cmp.rowSelect, 'emit');
      const detailSelect = spyOn(cmp.detailSelect, 'emit');

      const [hostBtn, clientBtn] = arrows();
      expect(hostBtn.disabled).toBeTrue();
      expect(clientBtn.disabled).toBeTrue();
      expect(clientBtn.parentElement!.getAttribute('title')).toBe('d3.complaints.table.openTicketForbidden');

      cmp.onResolvedAction(resolvedRow('customer'));
      cmp.onResolvedAction(resolvedRow('host'));
      expect(rowSelect).not.toHaveBeenCalled();
      expect(detailSelect).not.toHaveBeenCalled();
    });

    it('+ ClientTickets.View: the client arrow opens the drawer, the host arrow stays off', () => {
      perms.set(['TicketsOverview.View', 'ClientTickets.View']);
      fixture.detectChanges();
      const rowSelect = spyOn(cmp.rowSelect, 'emit');

      const [hostBtn, clientBtn] = arrows();
      expect(hostBtn.disabled).toBeTrue();
      expect(clientBtn.disabled).toBeFalse();
      expect(clientBtn.parentElement!.hasAttribute('title')).toBeFalse();
      clientBtn.click();
      expect(rowSelect).toHaveBeenCalledTimes(1);
    });

    it('unchanged: full permissions open both (client → drawer, host → detail page)', () => {
      perms.set(['TicketsOverview.View', 'ClientTickets.View', 'MerchantTickets.View']);
      fixture.detectChanges();
      const rowSelect = spyOn(cmp.rowSelect, 'emit');
      const detailSelect = spyOn(cmp.detailSelect, 'emit');

      const [hostBtn, clientBtn] = arrows();
      hostBtn.click();
      clientBtn.click();
      expect(detailSelect).toHaveBeenCalledTimes(1);
      expect(rowSelect).toHaveBeenCalledTimes(1);
    });
  });

  describe('client ticket drawer', () => {
    const hub = {
      newMessage$: new Subject(), resynced$: new Subject(),
      typingIndicator$: new Subject(), participantOnline$: new Subject(), participantOffline$: new Subject(),
      sessionResolved$: new Subject(), agentReleased$: new Subject(),
      reconnecting: signal(false),
      sendTyping: () => {}, leaveChat: () => Promise.resolve(), joinChat: () => Promise.resolve(), markSeen: () => {},
    };

    function render(loadState: ChatLoadState, opts: { viewOnly?: boolean; messages?: unknown[] } = {}) {
      TestBed.configureTestingModule({
        imports: [ComplaintChatComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          { provide: ComplaintService, useValue: {} },
          { provide: ClientSupportHubService, useValue: hub },
          { provide: ToastrService, useValue: toastr },
          { provide: PermissionService, useValue: { canWrite: () => true } },
          {
            provide: LoginService,
            useValue: {
              // BUG-4117: the composer / close follow ClientTickets.Reply / Update (+ Claim on an unassigned ticket).
              permissions: signal(['ClientTickets.View', 'ClientTickets.Reply', 'ClientTickets.Update', 'ClientTickets.Claim']),
              sidebar: signal([]), getUser: () => null,
            },
          },
        ],
      });
      const fixture = TestBed.createComponent(ComplaintChatComponent);
      fixture.componentInstance.complaint = { ...resolvedRow('customer'), resolved: false, messages: opts.messages ?? [] } as Complaint;
      fixture.componentInstance.viewOnly = opts.viewOnly ?? false;
      fixture.componentInstance.loadState = loadState;
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('403: «ليس لديك صلاحية», not «لا توجد رسائل بعد», no composer or resolve button', () => {
      const el = render('forbidden');
      expect(el.textContent).toContain('d3.state.forbidden');
      expect(el.textContent).toContain('d3.state.forbiddenDesc');
      expect(el.textContent).not.toContain('d3.complaints.chat.noMessages');
      expect(el.querySelector('.chat-composer')).toBeNull();
      expect(el.querySelector('.resolve-chat-btn')).toBeNull();
    });

    it('while loading: a spinner, not «لا توجد رسائل بعد»', () => {
      const el = render('loading');
      expect(el.querySelector('.no-messages .reply-spinner')).not.toBeNull();
      expect(el.textContent).not.toContain('d3.complaints.chat.noMessages');
    });

    it('unchanged: a loaded empty thread still says «لا توجد رسائل بعد» and keeps the composer', () => {
      const el = render('ready');
      expect(el.textContent).toContain('d3.complaints.chat.noMessages');
      expect(el.textContent).not.toContain('d3.state.forbidden');
      expect(el.querySelector('.chat-composer')).not.toBeNull();
    });
  });
});
