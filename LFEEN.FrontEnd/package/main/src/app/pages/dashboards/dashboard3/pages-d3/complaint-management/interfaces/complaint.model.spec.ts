import {
  TICKET_ATTACHMENT_ACCEPT, TICKET_ATTACHMENT_MAX_BYTES, TicketDetail,
  findTicketAttachment, isAllowedTicketAttachment, ticketAttachmentRejection, messageAttachments,
  normalizeComplaintReason, isClosedTicketStatus, clientPhoneUnlessName,
  CLIENT_TICKET_STATUS_OPTIONS, clientTicketStatusesFor, HOST_TICKET_STATUS_OPTIONS, hostTicketsIsOpen,
  visibleComplaintTabs, initialComplaintTab, ComplaintTab,
} from './complaint.model';
import { ComplaintService } from '../services/complaint.service';

// BUG-4124: each complaints tab shows only for a role whose API it may read.
describe('complaints tabs by permission (BUG-4124)', () => {
  const ALL: ComplaintTab[] = ['hosts', 'customers', 'resolved', 'ratings', 'employees'];

  it('ClientTickets.View only → customers and ratings', () => {
    expect(visibleComplaintTabs(['ClientTickets.View'])).toEqual(['customers', 'ratings']);
  });

  it('maps each module to its tab', () => {
    expect(visibleComplaintTabs(['MerchantTickets.View'])).toEqual(['hosts']);
    expect(visibleComplaintTabs(['TicketsOverview.View'])).toEqual(['resolved']);
    expect(visibleComplaintTabs(['Complaints.View'])).toEqual(['employees']);
    expect(visibleComplaintTabs(['clienttickets.viewallratings'])).toEqual(['customers', 'ratings']);
  });

  it('every view permission → all five tabs in strip order', () => {
    expect(visibleComplaintTabs([
      'Complaints.View', 'TicketsOverview.View', 'ClientTickets.View', 'MerchantTickets.View',
    ])).toEqual(ALL);
  });

  it('does not read TicketsOverview as the tickets module', () => {
    expect(visibleComplaintTabs(['TicketsOverview.View', 'ClientTickets.View'])).toEqual(['customers', 'resolved', 'ratings']);
  });

  it('keeps every tab when none of the modules is known (no regression)', () => {
    expect(visibleComplaintTabs([])).toEqual(ALL);
    expect(visibleComplaintTabs(null)).toEqual(ALL);
    expect(visibleComplaintTabs(['Bookings.View'])).toEqual(ALL);
  });

  it('keeps every tab when the role holds the modules but no view permission', () => {
    expect(visibleComplaintTabs(['Complaints.Manage'])).toEqual(ALL);
  });

  it('opens the requested tab only when visible, else customers, else the first visible', () => {
    expect(initialComplaintTab('hosts', ['customers', 'ratings'])).toBe('customers');
    expect(initialComplaintTab('ratings', ['customers', 'ratings'])).toBe('ratings');
    expect(initialComplaintTab(null, ['hosts', 'resolved'])).toBe('hosts');
    expect(initialComplaintTab('bogus', ['employees'])).toBe('employees');
    expect(initialComplaintTab(null, ALL)).toBe('customers');
  });
});

// BUG-3917: each customers-tab status option returns exactly the rows badged with its label.
describe('client ticket status filter (BUG-3917)', () => {
  it('"In Progress" covers Assigned and InProgress', () => {
    expect(clientTicketStatusesFor('Assigned')).toEqual(['Assigned', 'InProgress']);
  });

  it('offers "Replied" for WaitingForClient', () => {
    const replied = CLIENT_TICKET_STATUS_OPTIONS.find(o => o.labelKey === 'd3.complaints.status.replied');
    expect(replied?.statuses).toEqual(['WaitingForClient']);
    expect(clientTicketStatusesFor('WaitingForClient')).toEqual(['WaitingForClient']);
  });

  it('keeps the single-status options as before', () => {
    expect(clientTicketStatusesFor('BotHandling')).toEqual(['BotHandling']);
    expect(clientTicketStatusesFor('PendingAgent')).toEqual(['PendingAgent']);
  });

  it('sends no status for "all", and an unknown value as-is', () => {
    expect(clientTicketStatusesFor(null)).toBeUndefined();
    expect(clientTicketStatusesFor(undefined)).toBeUndefined();
    expect(clientTicketStatusesFor('')).toBeUndefined();
    expect(clientTicketStatusesFor('Something')).toEqual(['Something']);
  });

  it('labels every option the way its rows are badged', () => {
    const badgeKey: Record<string, string> = {
      bot: 'd3.complaints.status.bot', pending: 'd3.complaints.status.pending',
      in_progress: 'd3.complaints.status.inProgress', replied: 'd3.complaints.status.replied',
    };
    const service = Object.create(ComplaintService.prototype) as ComplaintService;
    for (const o of CLIENT_TICKET_STATUS_OPTIONS) {
      for (const s of o.statuses) {
        expect(badgeKey[service.mapClientTicketStatus(s)]).withContext(s).toBe(o.labelKey);
      }
    }
  });

  it('covers every open status a row can show', () => {
    const covered = CLIENT_TICKET_STATUS_OPTIONS.flatMap(o => o.statuses);
    for (const s of ['BotHandling', 'PendingAgent', 'Assigned', 'InProgress', 'WaitingForClient']) {
      expect(covered).withContext(s).toContain(s);
    }
  });
});

// BUG-3935: the hosts-tab status filter offers every status a host ticket row can show
// (New=1 … Closed=5), each named like its row badge.
describe('host ticket status filter (BUG-3935)', () => {
  const badgeKey: Record<string, string> = {
    new: 'd3.complaints.status.new', pending: 'd3.complaints.status.pending',
    in_progress: 'd3.complaints.status.inProgress', resolved: 'd3.complaints.status.resolved',
    closed: 'd3.complaints.status.closed',
  };

  it('offers the five GET /api/tickets status codes', () => {
    expect(HOST_TICKET_STATUS_OPTIONS.map(o => o.value)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('labels every option the way its rows are badged', () => {
    const service = Object.create(ComplaintService.prototype) as ComplaintService;
    for (const o of HOST_TICKET_STATUS_OPTIONS) {
      expect(badgeKey[service.mapTicketStatus(o.value)]).withContext(o.value).toBe(o.labelKey);
      expect(badgeKey[service.mapTicketStatus(Number(o.value))]).withContext(`#${o.value}`).toBe(o.labelKey);
    }
  });

  it('keeps the existing codes 1 and 2 so saved filter links still work', () => {
    expect(HOST_TICKET_STATUS_OPTIONS.find(o => o.value === '1')?.labelKey).toBe('d3.complaints.status.new');
    expect(HOST_TICKET_STATUS_OPTIONS.find(o => o.value === '2')?.labelKey).toBe('d3.complaints.status.pending');
  });
});

// BUG-3902: "all statuses" on the hosts tab is the open queue; a picked status goes alone.
describe('hostTicketsIsOpen (BUG-3902)', () => {
  it('asks for open tickets only when no status is picked', () => {
    expect(hostTicketsIsOpen(null)).toBeTrue();
    expect(hostTicketsIsOpen(undefined)).toBeTrue();
    expect(hostTicketsIsOpen('')).toBeTrue();
  });

  it('sends no isOpen with a picked status, so Resolved/Closed stay reachable', () => {
    for (const o of HOST_TICKET_STATUS_OPTIONS) {
      expect(hostTicketsIsOpen(o.value)).withContext(o.value).toBeUndefined();
    }
  });
});

// BUG-3904: the client chat opens read-only for every final session state, not only
// Resolved/Closed — ClosedByAdmin/ClosedByClient deep links offered Close and a composer.
describe('isClosedTicketStatus', () => {
  it('treats every final client session state as closed', () => {
    for (const s of ['Resolved', 'Closed', 'ClosedByClient', 'ClosedByAdmin']) {
      expect(isClosedTicketStatus(s)).withContext(s).toBeTrue();
    }
  });

  it('treats any status with a closedAtUtc as closed', () => {
    expect(isClosedTicketStatus('InProgress', '2026-12-01T03:50:00Z')).toBeTrue();
  });

  it('keeps open states open', () => {
    for (const s of ['New', 'BotHandling', 'PendingAgent', 'Assigned', 'InProgress', 'WaitingForClient']) {
      expect(isClosedTicketStatus(s, null)).withContext(s).toBeFalse();
    }
    expect(isClosedTicketStatus(undefined)).toBeFalse();
  });
});

// TAS-0363: a complaint's reason is shown by its name whichever way the API sends it.
describe('normalizeComplaintReason', () => {
  it('keeps a known name, in any case', () => {
    expect(normalizeComplaintReason('Dissatisfaction')).toBe('Dissatisfaction');
    expect(normalizeComplaintReason('noservice')).toBe('NoService');
  });

  it('reads the enum number', () => {
    expect(normalizeComplaintReason(1)).toBe('NoService');
    expect(normalizeComplaintReason('3')).toBe('Dissatisfaction');
  });

  it('reads the client app\'s old "Behavior" as InappropriateManner', () => {
    expect(normalizeComplaintReason('Behavior')).toBe('InappropriateManner');
  });

  it('leaves an unknown value as sent and an empty one empty', () => {
    expect(normalizeComplaintReason('Something')).toBe('Something');
    expect(normalizeComplaintReason(null)).toBe('');
  });
});

/** A File of a given size without allocating it (size is read-only on real Files). */
function fakeFile(name: string, type: string, size: number): File {
  const file = new File([''], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('ticket reply attachments (BUG-2409)', () => {
  it('accepts images, PDF, Word and Excel', () => {
    expect(isAllowedTicketAttachment(fakeFile('ok.pdf', 'application/pdf', 44))).toBeTrue();
    expect(isAllowedTicketAttachment(fakeFile('photo.JPG', 'image/jpeg', 100))).toBeTrue();
    expect(isAllowedTicketAttachment(fakeFile('sheet.xlsx', '', 100))).toBeTrue();
  });

  it('refuses executables, renamed files and names without an extension', () => {
    expect(isAllowedTicketAttachment(fakeFile('big.exe', 'application/x-msdownload', 100))).toBeFalse();
    expect(isAllowedTicketAttachment(fakeFile('video.pdf', 'video/mp4', 100))).toBeFalse();
    expect(isAllowedTicketAttachment(fakeFile('pdf', '', 100))).toBeFalse();
  });

  it('gives the reason a file is refused', () => {
    expect(ticketAttachmentRejection(fakeFile('big.exe', '', 29.6 * 1024 * 1024))).toBe('type');
    expect(ticketAttachmentRejection(fakeFile('big.pdf', 'application/pdf', TICKET_ATTACHMENT_MAX_BYTES + 1))).toBe('size');
    expect(ticketAttachmentRejection(fakeFile('empty.pdf', 'application/pdf', 0))).toBe('empty');
    expect(ticketAttachmentRejection(fakeFile(`${'a'.repeat(252)}.pdf`, 'application/pdf', 10))).toBe('name');
    expect(ticketAttachmentRejection(fakeFile('max.pdf', 'application/pdf', TICKET_ATTACHMENT_MAX_BYTES))).toBeNull();
  });

  it('builds the file picker filter from the same list', () => {
    expect(TICKET_ATTACHMENT_ACCEPT).toContain('.pdf');
    expect(TICKET_ATTACHMENT_ACCEPT).toContain('application/pdf');
    expect(TICKET_ATTACHMENT_ACCEPT).not.toContain('.exe');
  });

  it('finds an attachment by id in the initial message, replies or legacy list', () => {
    const att = (externalId: string) => ({ externalId, fileName: `${externalId}.pdf`, fileUrl: `https://r2/${externalId}`, contentType: 'application/pdf', sizeBytes: 44, createdAt: '' });
    const ticket = {
      initialMessage: { attachment: att('a1') },
      messages: [{ attachment: null }, { attachment: att('a2') }],
      attachments: [att('a3')],
    } as unknown as TicketDetail;

    expect(findTicketAttachment(ticket, 'a1')?.fileUrl).toBe('https://r2/a1');
    expect(findTicketAttachment(ticket, 'a2')?.fileUrl).toBe('https://r2/a2');
    expect(findTicketAttachment(ticket, 'a3')?.fileUrl).toBe('https://r2/a3');
    expect(findTicketAttachment(ticket, 'missing')).toBeNull();
  });

  // BUG-4465: a host message can carry up to 5 files in attachments[]; `attachment` is the first.
  describe('messageAttachments (BUG-4465)', () => {
    const att = (externalId: string) => ({ externalId, fileName: `${externalId}.png`, fileUrl: `https://r2/${externalId}`, contentType: 'image/png', sizeBytes: 44, createdAt: '' });

    it('returns every file of attachments[], in order, without repeating `attachment`', () => {
      const ids = messageAttachments({ attachment: att('f1'), attachments: [att('f1'), att('f2'), att('f3')] }).map(a => a.externalId);
      expect(ids).toEqual(['f1', 'f2', 'f3']);
    });

    it('unchanged: older responses with `attachment` only still show that file', () => {
      expect(messageAttachments({ attachment: att('f1') }).map(a => a.externalId)).toEqual(['f1']);
      expect(messageAttachments({ attachment: att('f1'), attachments: [] }).map(a => a.externalId)).toEqual(['f1']);
      expect(messageAttachments({ attachment: att('f1'), attachments: null }).map(a => a.externalId)).toEqual(['f1']);
    });

    it('list without `attachment` → the list', () => {
      expect(messageAttachments({ attachment: null, attachments: [att('f1'), att('f2')] }).map(a => a.externalId)).toEqual(['f1', 'f2']);
    });

    it('no files / no message → empty', () => {
      expect(messageAttachments({ attachment: null })).toEqual([]);
      expect(messageAttachments(null)).toEqual([]);
      expect(messageAttachments(undefined)).toEqual([]);
    });

    it('findTicketAttachment finds a file that is only in a message\'s attachments[] (fresh link after 12 min)', () => {
      const ticket = {
        initialMessage: { attachment: att('i1'), attachments: [att('i1'), att('i2'), att('i3')] },
        messages: [{ attachment: att('r1'), attachments: [att('r1'), att('r2')] }],
      } as unknown as TicketDetail;
      expect(findTicketAttachment(ticket, 'i3')?.fileUrl).toBe('https://r2/i3');
      expect(findTicketAttachment(ticket, 'r2')?.fileUrl).toBe('https://r2/r2');
    });
  });
});

// BUG-4107: a client with no name comes back with the phone as the name — don't repeat it under it.
describe('clientPhoneUnlessName (BUG-4107)', () => {
  it('shows the phone under a real name', () => {
    expect(clientPhoneUnlessName('محمد علاء الدين', '+966599999999')).toBe('+966599999999');
    expect(clientPhoneUnlessName('Client 0500071101', '+966500071101')).toBe('+966500071101');
  });

  it('hides it when the name is that same number, in any form', () => {
    for (const name of ['+966500071101', '966500071101', '0500071101', '00966500071101', ' +966 50 007 1101 ']) {
      expect(clientPhoneUnlessName(name, '+966500071101')).withContext(name).toBeNull();
    }
  });

  it('keeps a different number, and returns null without a phone', () => {
    expect(clientPhoneUnlessName('+966500071102', '+966500071101')).toBe('+966500071101');
    expect(clientPhoneUnlessName('-', '+966500071101')).toBe('+966500071101');
    expect(clientPhoneUnlessName('محمد', null)).toBeNull();
    expect(clientPhoneUnlessName('محمد', '  ')).toBeNull();
  });
});
