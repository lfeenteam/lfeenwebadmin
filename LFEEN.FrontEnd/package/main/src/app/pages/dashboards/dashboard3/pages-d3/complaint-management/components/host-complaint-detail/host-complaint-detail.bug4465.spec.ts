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
import { TicketAttachment, TicketDetail } from '../../interfaces/complaint.model';
import { PermissionService } from '../../../../services/permission.service';
import { PageTitleOverrideService } from '../../../../services/page-title-override.service';
import { LoginService } from '../../../../services/login/login.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const TICKET_ID = 'a1c95724-40ad-4167-90a7-8b4400032d92';

const att = (externalId: string): TicketAttachment => ({
  externalId, fileName: `${externalId}.pdf`, fileUrl: `https://r2/${externalId}`,
  previewUrl: `https://r2/${externalId}?inline`, contentType: 'application/pdf', sizeBytes: 1024, createdAt: '',
});

/** BUG-4465: GET api/tickets/{id} after REL-0917 — each message has attachments[] (all files)
 * and attachment (the first one). */
const ticket = (extra: Partial<TicketDetail> = {}): TicketDetail => ({
  externalId: TICKET_ID, ticketNumber: 'TK-20261223-72204611', subject: 'فاتورة',
  status: 'PendingAdminReply', statusName: 'PendingAdminReply', priority: 'Medium', department: 'Support',
  assignedAdminUserId: null, assignedAdminName: null,
  createdByType: 'Merchant', createdByUserId: 'm1', closedAtUtc: null,
  initialMessage: {
    externalId: 'msg0', body: 'مرفق الفاتورة والصور', senderType: 'Merchant', senderTypeName: 'Merchant',
    senderName: 'هوست', createdAt: '2026-12-23T10:00:00Z',
    attachment: att('i1'), attachments: [att('i1'), att('i2'), att('i3')],
  } as any,
  messages: [{
    externalId: 'msg1', body: 'صورتان إضافيتان', senderType: 'Merchant', senderTypeName: 'Merchant',
    senderName: 'هوست', createdAt: '2026-12-23T11:00:00Z',
    attachment: att('r1'), attachments: [att('r1'), att('r2')],
  } as any],
  statusHistory: [],
  ...extra,
});

describe('HostComplaintDetailComponent message attachments (BUG-4465)', () => {
  let fixture: ComponentFixture<HostComplaintDetailComponent>;

  function setup(detail: TicketDetail) {
    TestBed.configureTestingModule({
      imports: [HostComplaintDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ id: TICKET_ID })),
            queryParamMap: of(convertToParamMap({})),
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
        },
        {
          provide: ComplaintService,
          useValue: {
            closeDialogTrigger: signal(0),
            detailReadOnly: signal(false),
            getTicketById: () => of(detail),
            mapTicketStatus: () => 'in_progress',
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

  const el = () => fixture.nativeElement as HTMLElement;
  const names = (selector: string) =>
    Array.from(el().querySelectorAll(`${selector} .attachment-card strong`)).map(s => s.textContent?.trim());

  it('shows all 3 files of the first message, not only the first', () => {
    setup(ticket());
    expect(names('.message-card')).toEqual(['i1.pdf', 'i2.pdf', 'i3.pdf']);
  });

  it('shows all files of a reply', () => {
    setup(ticket());
    expect(names('.thread .support-reply-card')).toEqual(['r1.pdf', 'r2.pdf']);
  });

  it('does not repeat any of them in the extra attachments section', () => {
    setup(ticket({ attachments: [att('i2'), att('r2')] }));
    expect(el().querySelector('.attachment-section')).toBeNull();
  });

  it('unchanged: an older response with `attachment` only shows that single file', () => {
    const t = ticket();
    t.initialMessage = { ...t.initialMessage, attachments: undefined };
    t.messages = [{ ...t.messages[0], attachments: undefined }];
    setup(t);
    expect(names('.message-card')).toEqual(['i1.pdf']);
    expect(names('.thread .support-reply-card')).toEqual(['r1.pdf']);
  });

  it('unchanged: a message without files shows no attachment card', () => {
    const t = ticket();
    t.initialMessage = { ...t.initialMessage, attachment: null, attachments: [] };
    t.messages = [{ ...t.messages[0], attachment: null, attachments: null }];
    setup(t);
    expect(names('.message-card')).toEqual([]);
    expect(names('.thread .support-reply-card')).toEqual([]);
  });
});
