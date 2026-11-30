import {
  TICKET_ATTACHMENT_ACCEPT, TICKET_ATTACHMENT_MAX_BYTES, TicketDetail,
  findTicketAttachment, isAllowedTicketAttachment, ticketAttachmentRejection,
} from './complaint.model';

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
});
