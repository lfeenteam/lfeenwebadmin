import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { HostComplaintDetailComponent } from './host-complaint-detail.component';
import { ComplaintService } from '../../services/complaint.service';
import { TicketDetail, TicketStatusHistory, ticketClosure, ticketLastUpdate } from '../../interfaces/complaint.model';
import { PermissionService } from '../../../../services/permission.service';
import { PageTitleOverrideService } from '../../../../services/page-title-override.service';
import { LoginService } from '../../../../services/login/login.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const TICKET_ID = '16df70ff-138b-46d7-b564-0ba96d511e54';
const LAST_MESSAGE = '2026-12-13T08:26:07.856Z';
const CLOSED_AT = '2026-12-16T08:53:37.392Z';

const history = (changedByType: string | number, toStatus = 'Closed', extra: Partial<TicketStatusHistory> = {}): TicketStatusHistory => ({
  fromStatus: 'WaitingMerchant', toStatus, changedByType,
  changedByUserId: '', changedByName: '', adminSenderRole: null, adminSenderDepartment: null,
  note: null, createdAt: CLOSED_AT, ...extra,
});

/** TK-20261006-3079 as GET api/tickets/{id} returns it: auto-closed by the system on 16/12,
 * last message on 13/12. */
const ticket = (extra: Partial<TicketDetail> = {}): TicketDetail => ({
  externalId: TICKET_ID, ticketNumber: 'TK-20261006-3079', subject: 'مشكلة في الحجز',
  status: 'Closed', statusName: 'Closed', priority: 'Medium', department: 'Support',
  assignedAdminUserId: 'a1', assignedAdminName: 'سارة محمد',
  createdByType: 'Merchant', createdByUserId: 'm1',
  closedAtUtc: CLOSED_AT, updatedAt: CLOSED_AT, lastMessageAtUtc: LAST_MESSAGE,
  initialMessage: {
    externalId: 'msg0', body: 'السلام عليكم', senderType: 'Merchant', senderTypeName: 'Merchant',
    senderName: 'هوست', createdAt: '2026-12-12T10:00:00Z',
  } as any,
  messages: [{
    externalId: 'msg1', body: 'تم الرد', senderType: 'Admin', senderTypeName: 'Admin',
    senderName: 'سارة محمد', createdAt: LAST_MESSAGE,
  } as any],
  statusHistory: [
    history('Admin', 'WaitingMerchant', { fromStatus: 'PendingAdminReply', createdAt: LAST_MESSAGE }),
    history('System', 'Closed', { note: 'Auto-closed by the system — no merchant reply within 3 days' }),
  ],
  ...extra,
});

describe('ticketClosure / ticketLastUpdate (BUG-4256)', () => {
  it('open ticket → no closure', () => {
    expect(ticketClosure(ticket({ status: 'WaitingMerchant', closedAtUtc: null }))).toBeNull();
  });

  it('auto-closed by the system → by system, at closedAtUtc', () => {
    expect(ticketClosure(ticket())).toEqual({ kind: 'closed', by: 'system', byName: null, at: CLOSED_AT });
  });

  it('closed by the merchant / an admin', () => {
    expect(ticketClosure(ticket({ statusHistory: [history('Merchant', 'Closed', { note: 'Closed by merchant' })] }))!.by).toBe('merchant');
    const admin = ticketClosure(ticket({ statusHistory: [history('Admin', 'Closed', { changedByName: ' أحمد علي ' })] }))!;
    expect(admin.by).toBe('admin');
    expect(admin.byName).toBe('أحمد علي');
  });

  it('accepts the numeric codes (Merchant 1, Admin 2, System 3) and numeric status 5', () => {
    expect(ticketClosure(ticket({ statusHistory: [history(3, '5')] }))!.by).toBe('system');
    expect(ticketClosure(ticket({ statusHistory: [history(2, 'Closed')] }))!.by).toBe('admin');
    expect(ticketClosure(ticket({ statusHistory: [history(1, 'Closed')] }))!.by).toBe('merchant');
  });

  it('Resolved stays its own kind', () => {
    expect(ticketClosure(ticket({ status: 'Resolved', statusHistory: [history('Admin', 'Resolved')] }))!.kind).toBe('resolved');
  });

  it('old ticket without a closing history entry → unknown, date from closedAtUtc', () => {
    expect(ticketClosure(ticket({ statusHistory: [] }))).toEqual({ kind: 'closed', by: 'unknown', byName: null, at: CLOSED_AT });
  });

  it('closedAtUtc missing → the closing entry\'s own time', () => {
    expect(ticketClosure(ticket({ status: 'Closed', closedAtUtc: null }))!.at).toBe(CLOSED_AT);
  });

  it('last update takes updatedAt / closedAtUtc over the last message', () => {
    expect(ticketLastUpdate(ticket())).toBe(CLOSED_AT);
  });

  it('without updatedAt/closedAtUtc it falls back to the latest status change or message', () => {
    expect(ticketLastUpdate(ticket({ updatedAt: undefined, closedAtUtc: null }))).toBe(CLOSED_AT);
    expect(ticketLastUpdate(ticket({ updatedAt: undefined, closedAtUtc: null, statusHistory: [] }))).toBe(LAST_MESSAGE);
  });

  it('unchanged: an open ticket with a newer reply shows the reply time', () => {
    const newer = '2026-12-14T09:00:00Z';
    const t = ticket({ status: 'WaitingMerchant', closedAtUtc: null, updatedAt: LAST_MESSAGE, statusHistory: [] });
    t.messages = [...t.messages, { ...t.messages[0], externalId: 'msg2', createdAt: newer }];
    expect(ticketLastUpdate(t)).toBe(newer);
  });
});

describe('HostComplaintDetailComponent closed banner & last update (BUG-4256)', () => {
  let fixture: ComponentFixture<HostComplaintDetailComponent>;

  function setup(detail: TicketDetail, query: Record<string, string> = {}) {
    TestBed.configureTestingModule({
      imports: [HostComplaintDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ id: TICKET_ID })),
            queryParamMap: of(convertToParamMap(query)),
            snapshot: { queryParamMap: convertToParamMap(query) },
          },
        },
        {
          provide: ComplaintService,
          useValue: {
            closeDialogTrigger: signal(0),
            detailReadOnly: signal(false),
            getTicketById: () => of(detail),
            mapTicketStatus: (s: string) => (s === 'Closed' ? 'closed' : s === 'Resolved' ? 'resolved' : 'in_progress'),
            assignErrorMessage: () => null,
          },
        },
        { provide: PermissionService, useValue: { canWrite: () => true } },
        { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
        {
          provide: LoginService,
          useValue: {
            permissions: signal(['MerchantTickets.View', 'MerchantTickets.Reply', 'MerchantTickets.Update', 'MerchantTickets.Assign']),
            sidebar: signal([]), getUser: () => null,
          },
        },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {}, info: () => {} } },
      ],
    });
    fixture = TestBed.createComponent(HostComplaintDetailComponent);
    fixture.detectChanges();
  }

  const banner = () => (fixture.nativeElement as HTMLElement).querySelector('.resolved-notice-bar')?.textContent?.trim() ?? null;

  it('auto-closed by the system: says so, and last update is the close date (16/12), not the last message (13/12)', () => {
    setup(ticket());
    const c = fixture.componentInstance;
    expect(banner()).toBe('d3.complaints.hostDetail.closedBy.system');
    expect(c.lastUpdateDate).toBe(c.formatDate(CLOSED_AT));
    expect(c.lastUpdateDate).not.toBe(c.formatDate(LAST_MESSAGE));
  });

  it('closed by an admin: names the admin', () => {
    setup(ticket({ statusHistory: [history('Admin', 'Closed', { changedByName: 'أحمد علي' })] }));
    expect(banner()).toBe('d3.complaints.hostDetail.closedBy.admin');
  });

  it('closed by the merchant', () => {
    setup(ticket({ statusHistory: [history('Merchant', 'Closed')] }));
    expect(banner()).toBe('d3.complaints.hostDetail.closedBy.merchant');
  });

  it('unchanged: Resolved keeps the original banner', () => {
    setup(ticket({ status: 'Resolved', statusHistory: [history('Admin', 'Resolved')] }));
    expect(banner()).toBe('d3.complaints.closeDialog.closedBanner');
  });

  it('unchanged: a closed ticket without history keeps the original banner', () => {
    setup(ticket({ statusHistory: [] }));
    expect(banner()).toBe('d3.complaints.closeDialog.closedBanner');
  });

  it('unchanged: an open ticket shows no closed banner and keeps the reply notice', () => {
    setup(ticket({ status: 'WaitingMerchant', closedAtUtc: null, updatedAt: LAST_MESSAGE, statusHistory: [] }));
    expect(banner()).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('.notice-bar')).not.toBeNull();
  });
});
