import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComplaintService } from './complaint.service';
import { environment } from 'src/environments/environment';
import { ClientChat, ClientTicket, ClientTicketDetail, Ticket, TicketsOverviewItem } from '../interfaces/complaint.model';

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

// BUG-3902: GET /api/tickets takes isOpen like client-tickets; omitted keeps every status.
describe('ComplaintService.getTickets isOpen param (BUG-3902)', () => {
  let service: ComplaintService;
  let http: HttpTestingController;
  const url = `${environment.apiBaseUrl}/api/tickets`;
  const empty = { data: [], totalCount: 0, totalPages: 0, page: 1, nextpage: null, stats: null };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ComplaintService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends isOpen=true / false as given', () => {
    service.getTickets({ isOpen: true }).subscribe();
    service.getTickets({ isOpen: false }).subscribe();
    const [open, closed] = http.match(r => r.url === url);
    expect(open.request.params.get('isOpen')).toBe('true');
    expect(closed.request.params.get('isOpen')).toBe('false');
    open.flush(empty);
    closed.flush(empty);
  });

  it('sends no isOpen when it is not given (old behaviour)', () => {
    service.getTickets({ status: '5' }).subscribe();
    const req = http.expectOne(r => r.url === url);
    expect(req.request.params.has('isOpen')).toBeFalse();
    expect(req.request.params.get('status')).toBe('5');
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

// BUG-4126: a host ticket is "Closed" whoever closed it — the resolved-tab badge follows
// closedByType (last statusHistory entry to Closed), not closedBySelf alone.
describe('ComplaintService resolved outcome (BUG-4126)', () => {
  let service: ComplaintService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ComplaintService);
  });

  const host = (extra: Partial<TicketsOverviewItem> = {}): TicketsOverviewItem => ({
    externalId: 'h1', ticketNumber: 'TK-20261110-6222', ticketType: 'Merchant', userName: 'محمد علاء الدين',
    subject: 's', repliedAtUtc: null, createdAt: '2026-11-10T00:00:00Z', status: 'Closed', closedBySelf: false, ...extra,
  });
  const client = (extra: Partial<TicketsOverviewItem> = {}): TicketsOverviewItem =>
    host({ ticketType: 'Client', ticketNumber: 'CTK-1', closedByType: undefined, ...extra });
  const outcome = (item: TicketsOverviewItem) => service.mapTicketsOverviewItemToComplaint(item).resolvedOutcome;

  it('a host ticket closed by the system is "auto-closed", not resolved by an agent', () => {
    expect(outcome(host({ closedByType: 'System' }))).toBe('autoClosed');
    expect(outcome(host({ closedByType: 3 }))).toBe('autoClosed');
    expect(outcome(host({ closedByType: ' system ' }))).toBe('autoClosed');
  });

  it('a host ticket closed by an admin is "closed by admin"', () => {
    expect(outcome(host({ closedByType: 'Admin' }))).toBe('closedByAdmin');
    expect(outcome(host({ closedByType: 2 }))).toBe('closedByAdmin');
  });

  it('a host ticket closed by the merchant is "closed by self"', () => {
    expect(outcome(host({ closedByType: 'Merchant', closedBySelf: true }))).toBe('closedBySelf');
    expect(outcome(host({ closedByType: 1 }))).toBe('closedBySelf');
  });

  it('closedByType wins over a stale closedBySelf', () => {
    expect(outcome(host({ closedByType: 'System', closedBySelf: true }))).toBe('autoClosed');
  });

  it('keeps the previous behaviour when closedByType is missing or unknown', () => {
    expect(outcome(host({ closedBySelf: true }))).toBe('closedBySelf');
    expect(outcome(host({ closedBySelf: false }))).toBe('resolvedByAgent');
    expect(outcome(host({ closedByType: null, closedBySelf: true }))).toBe('closedBySelf');
    expect(outcome(host({ closedByType: 'Other' }))).toBe('resolvedByAgent');
  });

  it('a Resolved host ticket stays "resolved by agent" even with an old closer', () => {
    expect(outcome(host({ status: 'Resolved', closedByType: 'System' }))).toBe('resolvedByAgent');
  });

  it('client tickets are unchanged', () => {
    expect(outcome(client({ status: 'ClosedByClient' }))).toBe('closedBySelf');
    expect(outcome(client({ status: 'ClosedByAdmin' }))).toBe('closedByAdmin');
    expect(outcome(client({ status: 'Resolved' }))).toBe('resolvedByAgent');
    expect(outcome(client({ status: 'Resolved', closedBySelf: true }))).toBe('closedBySelf');
    // closedByType is host-only — ignored on a client row.
    expect(outcome(client({ status: 'Resolved', closedByType: 'System' }))).toBe('resolvedByAgent');
  });

  it('host rows show the requester name (userName), falling back to the account', () => {
    expect(service.mapTicketsOverviewItemToComplaint(host()).clientName).toBe('محمد علاء الدين');
    expect(service.mapTicketsOverviewItemToComplaint(host({ userName: null, accountName: 'Lfeen' })).clientName).toBe('Lfeen');
  });

  // BUG-4822: a captain's ticket comes back as ticketType "Merchant" with isFromDriver.
  it('a captain ticket in the resolved tab carries isFromDriver and its source label', () => {
    const c = service.mapTicketsOverviewItemToComplaint(host({
      ticketNumber: 'TK-20261222-89645798', userName: 'كابتن لفين التجريبي', closedBySelf: true,
      source: 'DriverApp', sourceName: 'كابتن', isFromDriver: true,
    }));
    expect(c.isFromDriver).toBeTrue();
    expect(c.sourceName).toBe('كابتن');
    expect(c.type).toBe('host');
    expect(c.resolvedOutcome).toBe('closedBySelf');
  });

  it('host, client and older responses are not marked as captain tickets', () => {
    const hostRow = service.mapTicketsOverviewItemToComplaint(
      host({ source: 'HostApp', sourceName: 'مضيف', isFromDriver: false }));
    expect(hostRow.isFromDriver).toBeFalse();
    expect(hostRow.sourceName).toBeNull();
    expect(service.mapTicketsOverviewItemToComplaint(host()).isFromDriver).toBeFalse();
    expect(service.mapTicketsOverviewItemToComplaint(client({ isFromDriver: true })).isFromDriver).toBeFalse();
  });

  // BUG-5236: a worker's ticket comes back as ticketType "Merchant" with source ServiceApp (no isFromWorker).
  it('a worker ticket in the resolved tab carries isFromWorker and its source label', () => {
    const c = service.mapTicketsOverviewItemToComplaint(host({
      ticketNumber: 'TK-20261229-96769812', closedBySelf: true,
      source: 'ServiceApp', sourceName: ' عامل ', isFromDriver: false,
    }));
    expect(c.isFromWorker).toBeTrue();
    expect(c.isFromDriver).toBeFalse();
    expect(c.sourceName).toBe('عامل');
    expect(c.type).toBe('host');
    expect(c.resolvedOutcome).toBe('closedBySelf');
    expect(service.mapTicketsOverviewItemToComplaint(host({ isFromWorker: true })).isFromWorker).toBeTrue();
  });

  it('host, captain, client and older responses are not marked as worker tickets', () => {
    expect(service.mapTicketsOverviewItemToComplaint(host({ source: 'HostApp', sourceName: 'مضيف' })).isFromWorker).toBeFalse();
    expect(service.mapTicketsOverviewItemToComplaint(host()).isFromWorker).toBeFalse();
    const captain = service.mapTicketsOverviewItemToComplaint(host({ source: 'DriverApp', sourceName: 'كابتن', isFromDriver: true }));
    expect(captain.isFromWorker).toBeFalse();
    expect(captain.sourceName).toBe('كابتن');
    expect(service.mapTicketsOverviewItemToComplaint(client({ source: 'ServiceApp' })).isFromWorker).toBeFalse();
  });
});

// BUG-4107: a client ticket carries the client's user id (profile link) and phone, so
// clients sharing the same name can be told apart.
describe('ComplaintService ticket client (BUG-4107)', () => {
  let service: ComplaintService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ComplaintService);
  });

  const listItem = (extra: Partial<ClientTicket> = {}): ClientTicket => ({
    externalId: 'ct1', chatExternalId: 'chat1', sessionNumber: 'CTK-20261029-8603', subject: 's',
    department: 'General', status: 'Assigned', priority: 'Normal', clientName: 'خالد شهاب أيمن آل صقر',
    assignedAgentName: null, lastMessagePreview: null, lastMessageAtUtc: null,
    createdAt: '2026-10-29T00:00:00Z', ...extra,
  });

  const detail = (extra: Partial<ClientTicketDetail> = {}): ClientTicketDetail => ({
    relatedBookingId: null, closedAtUtc: null, messages: [], statusHistory: [],
    externalId: 'ct1', sessionNumber: 'CTK-20261029-8603', subject: 's', department: 'General',
    status: 'Assigned', priority: 'Normal', clientName: 'خالد شهاب أيمن آل صقر', assignedAgentName: null,
    lastMessagePreview: null, lastMessageAtUtc: null, createdAt: '2026-10-29T00:00:00Z', ...extra,
  });

  const chat = (): ClientChat => ({
    externalId: 'chat1', currentSessionExternalId: 'ct1', clientLastReadAtUtc: null, agentLastReadAtUtc: null,
    sessions: [{
      externalId: 'ct1', sessionNumber: 'CTK-20261029-8603', department: 'General', status: 'Assigned',
      currentHandler: 'Agent', assignedAgentName: null, createdAt: '2026-10-29T00:00:00Z',
      closedAtUtc: null, messages: [], hasMoreMessages: false,
    }],
  });

  it('shows the phone under the name and keeps the client id', () => {
    const c = service.mapClientTicketToComplaint(listItem({ clientUserId: ' u-1 ', clientPhone: '+966501111171' }));
    expect(c.clientCode).toBe('+966501111171');
    expect(c.clientPhone).toBe('+966501111171');
    expect(c.clientUserId).toBe('u-1');
  });

  it('falls back to "-" for older API responses and blank values', () => {
    for (const extra of [{}, { clientUserId: null, clientPhone: null }, { clientUserId: ' ', clientPhone: '' }]) {
      const c = service.mapClientTicketToComplaint(listItem(extra));
      expect(c.clientCode).toBe('-');
      expect(c.clientPhone).toBeNull();
      expect(c.clientUserId).toBeNull();
    }
  });

  it('reads the client from the ticket detail, else keeps the list row\'s', () => {
    const row = service.mapClientTicketToComplaint(listItem({ clientUserId: 'u-1', clientPhone: '+966501111171' }));

    const fromDetail = service.mapClientTicketDetailToComplaint(detail({ clientUserId: 'u-2', clientPhone: '+966502222272' }), row);
    expect(fromDetail.clientUserId).toBe('u-2');
    expect(fromDetail.clientCode).toBe('+966502222272');

    const olderDetail = service.mapClientTicketDetailToComplaint(detail(), row);
    expect(olderDetail.clientUserId).toBe('u-1');
    expect(olderDetail.clientPhone).toBe('+966501111171');
    expect(olderDetail.clientCode).toBe('+966501111171');
  });

  it('keeps the client when the open chat replaces the row', () => {
    const row = service.mapClientTicketToComplaint(listItem({ clientUserId: 'u-1', clientPhone: '+966501111171' }));
    const opened = service.mapClientChatToComplaint(chat(), row);
    expect(opened.clientUserId).toBe('u-1');
    expect(opened.clientPhone).toBe('+966501111171');
    expect(opened.clientCode).toBe('+966501111171');

    const noSession = service.mapClientChatToComplaint({ ...chat(), sessions: [] }, row);
    expect(noSession.clientUserId).toBe('u-1');
  });

  // BUG-4578: the resolved tab opens a ticket from its detail; without the flag the chat never
  // loaded the messages older than the latest 30.
  it('carries hasMoreMessages from the ticket detail (false when the API leaves it out)', () => {
    const row = service.mapClientTicketToComplaint(listItem());
    expect(service.mapClientTicketDetailToComplaint(detail({ hasMoreMessages: true }), row).hasMoreMessages).toBeTrue();
    expect(service.mapClientTicketDetailToComplaint(detail({ hasMoreMessages: false }), row).hasMoreMessages).toBeFalse();
    expect(service.mapClientTicketDetailToComplaint(detail(), row).hasMoreMessages).toBeFalse();
  });

  // The resolved tab (tickets-overview/resolved) carries the same two fields on client rows.
  const resolved = (extra: Partial<TicketsOverviewItem> = {}): TicketsOverviewItem => ({
    externalId: 'o1', ticketNumber: 'CTK-1', ticketType: 'Client', userName: 'محمد علاء الدين',
    subject: 's', repliedAtUtc: null, createdAt: '2026-12-01T00:00:00Z', ...extra,
  });

  it('shows the phone on client rows of the resolved tab', () => {
    const a = service.mapTicketsOverviewItemToComplaint(resolved({ clientUserId: '8a543ad4', clientPhone: '+966599999999' }));
    const b = service.mapTicketsOverviewItemToComplaint(resolved({ clientUserId: 'ae12d6b9', clientPhone: ' +201031845453 ' }));
    expect(a.clientUserId).toBe('8a543ad4');
    expect(a.clientPhone).toBe('+966599999999');
    expect(a.clientCode).toBe('+966599999999');
    expect(b.clientUserId).toBe('ae12d6b9');
    expect(b.clientCode).toBe('+201031845453');
    // still no account on a client row (BUG-4108)
    expect(a.accountId).toBeUndefined();
  });

  it('keeps resolved client rows as before for older API responses', () => {
    for (const extra of [{}, { clientUserId: null, clientPhone: null }, { clientUserId: '', clientPhone: ' ' }]) {
      const c = service.mapTicketsOverviewItemToComplaint(resolved(extra));
      expect(c.clientCode).toBe('-');
      expect(c.clientUserId).toBeNull();
      expect(c.clientPhone).toBeNull();
    }
  });

  it('never puts a client id or phone on host rows of the resolved tab', () => {
    const host = service.mapTicketsOverviewItemToComplaint(
      resolved({ ticketType: 'Merchant', clientUserId: 'u-x', clientPhone: '+966500000000', accountId: 'acc-1', accountName: 'Lfeen' }));
    expect(host.clientUserId).toBeUndefined();
    expect(host.clientPhone).toBeUndefined();
    expect(host.clientCode).toBe('-');
    expect(host.accountId).toBe('acc-1');
  });

  it('keeps the resolved row\'s client when its ticket is opened', () => {
    const row = service.mapTicketsOverviewItemToComplaint(resolved({ clientUserId: '8a543ad4', clientPhone: '+966599999999' }));
    const opened = service.mapClientTicketDetailToComplaint(detail(), row);
    expect(opened.clientUserId).toBe('8a543ad4');
    expect(opened.clientPhone).toBe('+966599999999');
  });
});

// BUG-3918: the hosts-tab building filter only loaded the newest 50 buildings, and its search
// box filtered those locally — older buildings ("Gulf House") could never be picked.
describe('ComplaintService.getPropertiesForFilter (BUG-3918)', () => {
  let service: ComplaintService;
  let http: HttpTestingController;
  const url = `${environment.apiBaseUrl}/api/properties`;
  const page = (names: [number, string][]) => ({
    data: names.map(([propertyId, name]) => ({ propertyId, name })),
    totalCount: 2024, totalPages: 41, page: 1, pageSize: 50,
  });

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ComplaintService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads the newest page with no search param when no term is given', () => {
    let result: unknown;
    service.getPropertiesForFilter().subscribe(r => (result = r));
    const req = http.expectOne(r => r.url === url);
    expect(req.request.params.get('pageNumber')).toBe('1');
    expect(req.request.params.get('pageSize')).toBe('50');
    expect(req.request.params.get('newestFirst')).toBe('true');
    expect(req.request.params.has('search')).toBeFalse();
    req.flush(page([[1, 'Elite houses']]));
    expect(result).toEqual([{ propertyId: 1, name: 'Elite houses' }]);
  });

  it('sends the trimmed term as search so the server looks through every building', () => {
    let result: unknown;
    service.getPropertiesForFilter('  Gulf House ').subscribe(r => (result = r));
    const req = http.expectOne(r => r.url === url);
    expect(req.request.params.get('search')).toBe('Gulf House');
    expect(req.request.params.get('pageNumber')).toBe('1');
    req.flush(page([[1987, 'Gulf House']]));
    expect(result).toEqual([{ propertyId: 1987, name: 'Gulf House' }]);
  });

  it('sends no search for a blank term', () => {
    service.getPropertiesForFilter('   ').subscribe();
    const req = http.expectOne(r => r.url === url);
    expect(req.request.params.has('search')).toBeFalse();
    req.flush(page([]));
  });

  it('returns an empty list when the response has no data', () => {
    let result: unknown;
    service.getPropertiesForFilter('x').subscribe(r => (result = r));
    http.expectOne(r => r.url === url).flush({});
    expect(result).toEqual([]);
  });
});
