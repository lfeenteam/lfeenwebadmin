import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComplaintService } from './complaint.service';
import { environment } from 'src/environments/environment';
import { Ticket, TicketsOverviewItem } from '../interfaces/complaint.model';

// BUG-3917: GET /api/client-tickets takes several statuses as a repeated ?status=, never "A,B"
// (the API ORs a comma-joined value bitwise into an unrelated status).
describe('ComplaintService.getClientTickets status param (BUG-3917)', () => {
  let service: ComplaintService;
  let http: HttpTestingController;
  const url = `${environment.apiBaseUrl}/api/client-tickets`;
  const empty = { data: [], totalCount: 0, totalPages: 0, page: 1, pageSize: 8 };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ComplaintService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('repeats status for each value', () => {
    service.getClientTickets({ isOpen: true, status: ['Assigned', 'InProgress'], page: 1, pageSize: 8 }).subscribe();
    const req = http.expectOne(r => r.url === url);
    expect(req.request.params.getAll('status')).toEqual(['Assigned', 'InProgress']);
    expect(req.request.params.get('isOpen')).toBe('true');
    expect(req.request.urlWithParams).toContain('status=Assigned&status=InProgress');
    expect(req.request.urlWithParams).not.toContain('Assigned,InProgress');
    req.flush(empty);
  });

  it('still sends a single status string as one value', () => {
    service.getClientTickets({ status: 'WaitingForClient' }).subscribe();
    const req = http.expectOne(r => r.url === url);
    expect(req.request.params.getAll('status')).toEqual(['WaitingForClient']);
    req.flush(empty);
  });

  it('sends no status when none or an empty list is given', () => {
    service.getClientTickets({ isOpen: true }).subscribe();
    service.getClientTickets({ isOpen: true, status: [] }).subscribe();
    const reqs = http.match(r => r.url === url);
    expect(reqs.length).toBe(2);
    for (const r of reqs) {
      expect(r.request.params.has('status')).toBeFalse();
      r.flush(empty);
    }
  });

  it('drops blanks and duplicates', () => {
    service.getClientTickets({ status: ['Assigned', ' ', 'Assigned', 'InProgress'] }).subscribe();
    const req = http.expectOne(r => r.url === url);
    expect(req.request.params.getAll('status')).toEqual(['Assigned', 'InProgress']);
    req.flush(empty);
  });
});

// BUG-4108: a host ticket carries the account it was opened from (SupportTicket.AccountId).
describe('ComplaintService ticket account (BUG-4108)', () => {
  let service: ComplaintService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ComplaintService);
  });

  const ticket = (extra: Partial<Ticket> = {}): Ticket => ({
    externalId: 't1', ticketNumber: 'TK-1', propertyId: null, propertyExternalId: null, propertyName: null,
    createdByName: 'اميره ابو زيد', subject: 's', department: 'Technical', departmentName: 'd',
    status: 'PendingAdminReply', statusName: '', priority: 'Normal', priorityName: '',
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', lastMessageAtUtc: null,
    assignedAdminUserId: null, assignedAdminName: null, ...extra,
  });

  const overview = (extra: Partial<TicketsOverviewItem> = {}): TicketsOverviewItem => ({
    externalId: 'o1', ticketNumber: 'TK-2', ticketType: 'Merchant', userName: 'اميره ابو زيد',
    subject: 's', repliedAtUtc: null, createdAt: '2026-12-01T00:00:00Z', ...extra,
  });

  it('maps the account of a host ticket in the list', () => {
    const c = service.mapTicketToComplaint(ticket({ accountId: 'acc-1', accountName: ' ابو مراد ' }));
    expect(c.accountId).toBe('acc-1');
    expect(c.accountName).toBe('ابو مراد');
    expect(c.clientName).toBe('اميره ابو زيد');
  });

  it('keeps the account empty for old tickets and older API responses', () => {
    for (const extra of [{ accountId: null, accountName: null }, {}, { accountId: ' ', accountName: '' }]) {
      const c = service.mapTicketToComplaint(ticket(extra));
      expect(c.accountId).toBeNull();
      expect(c.accountName).toBeNull();
      expect(c.clientName).toBe('اميره ابو زيد');
    }
  });

  it('maps the account on host rows of the resolved tab only', () => {
    const host = service.mapTicketsOverviewItemToComplaint(overview({ accountId: 'acc-1', accountName: 'Lfeen' }));
    expect(host.accountId).toBe('acc-1');
    expect(host.accountName).toBe('Lfeen');
    expect(host.clientName).toBe('اميره ابو زيد');

    const client = service.mapTicketsOverviewItemToComplaint(
      overview({ ticketType: 'Client', accountId: 'acc-1', accountName: 'Lfeen' }));
    expect(client.accountId).toBeUndefined();
    expect(client.accountName).toBeUndefined();
  });
});
