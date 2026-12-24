import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from 'src/environments/environment';
import { ComplaintService } from '../../../../pages-d3/complaint-management/services/complaint.service';
import { Ticket, toTicketSource } from '../../../../pages-d3/complaint-management/interfaces/complaint.model';
import { NavItem, canReadMerchantTickets, withRideTickets } from '../../../../services/sidebar.service';
import { readRideTicketsState, rideTicketTone, rideTicketsQuery } from './ride-tickets.component';

// TAS-3545: captains' support tickets (GET api/tickets, source=DriverApp, isFromDriver).

const captainTicket = (over: Partial<Ticket> = {}): Ticket => ({
  externalId: '4b8e',
  ticketNumber: 'TK-20261216-48213907',
  propertyId: null as unknown as number,
  propertyName: null as unknown as string,
  accountId: null,
  accountName: null,
  createdByName: 'أحمد محمد',
  subject: 'التطبيق يُغلق وأنا متصل',
  department: 'Technical',
  departmentName: 'مشكلة تقنية',
  status: 'PendingAdminReply',
  statusName: '',
  priority: 'Normal',
  priorityName: 'عادية',
  createdAt: '2026-12-16T07:14:00Z',
  updatedAt: '2026-12-16T07:40:00Z',
  lastMessageAtUtc: '2026-12-16T07:40:00Z',
  assignedAdminUserId: null,
  assignedAdminName: null,
  source: 'DriverApp',
  sourceName: 'كابتن',
  isFromWorker: false,
  isFromDriver: true,
  ...over,
} as Ticket);

describe('Ride tickets page state (TAS-3545)', () => {
  it('opens on open tickets, page 1, no search', () => {
    expect(readRideTicketsState({})).toEqual({ view: 'open', search: '', page: 1 });
  });

  it('reads view, search and page from the URL and ignores unknown values', () => {
    expect(readRideTicketsState({ view: 'resolved', q: '  TK-1 ', page: '3' })).toEqual({ view: 'resolved', search: 'TK-1', page: 3 });
    expect(readRideTicketsState({ view: 'nope', page: 'x' })).toEqual({ view: 'open', search: '', page: 1 });
  });

  it('always asks for captain tickets only', () => {
    for (const view of ['open', 'resolved', 'all'] as const) {
      expect(rideTicketsQuery({ view, search: '', page: 1 }).source).toBe('DriverApp');
    }
  });

  it('maps the tabs to isOpen (open = true, resolved = false, all = omitted)', () => {
    expect(rideTicketsQuery({ view: 'open', search: '', page: 1 }).isOpen).toBeTrue();
    expect(rideTicketsQuery({ view: 'resolved', search: '', page: 1 }).isOpen).toBeFalse();
    expect(rideTicketsQuery({ view: 'all', search: '', page: 1 }).isOpen).toBeUndefined();
  });

  it('colours statuses: waiting = open, with the captain = acknowledged, finished = resolved', () => {
    expect(rideTicketTone('new')).toBe('is-open');
    expect(rideTicketTone('pending')).toBe('is-open');
    expect(rideTicketTone('in_progress')).toBe('is-acknowledged');
    expect(rideTicketTone('resolved')).toBe('is-resolved');
    expect(rideTicketTone('closed')).toBe('is-resolved');
  });
});

describe('GET api/tickets with source=DriverApp (TAS-3545)', () => {
  let service: ComplaintService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ComplaintService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends source=DriverApp and isOpen=true', () => {
    service.getTickets(rideTicketsQuery({ view: 'open', search: 'تطبيق', page: 2 })).subscribe();
    const req = http.expectOne(r => r.url === `${environment.apiBaseUrl}/api/tickets`);
    expect(req.request.params.get('source')).toBe('DriverApp');
    expect(req.request.params.get('isOpen')).toBe('true');
    expect(req.request.params.get('search')).toBe('تطبيق');
    expect(req.request.params.get('page')).toBe('2');
    req.flush({ data: [], totalCount: 0, page: 2, nextpage: null, totalPages: 1, stats: null });
  });

  it('keeps isFromDriver on the list row; worker and host rows stay false', () => {
    expect(service.mapTicketToComplaint(captainTicket()).isFromDriver).toBeTrue();
    expect(service.mapTicketToComplaint(captainTicket({ isFromDriver: false, isFromWorker: true, source: 'ServiceApp' })).isFromDriver).toBeFalse();
    expect(service.mapTicketToComplaint(captainTicket({ isFromDriver: undefined, source: 'HostApp' })).isFromDriver).toBeFalse();
  });
});

describe('Lfeen complaints source filter (TAS-3545)', () => {
  it('accepts the captain source next to host and worker', () => {
    expect(toTicketSource('DriverApp')).toBe('DriverApp');
    expect(toTicketSource('HostApp')).toBe('HostApp');
    expect(toTicketSource('ServiceApp')).toBe('ServiceApp');
  });

  it('treats "all" and unknown values as no filter', () => {
    expect(toTicketSource('all')).toBeNull();
    expect(toTicketSource('Other')).toBeNull();
    expect(toTicketSource(undefined)).toBeNull();
  });
});

describe('Ride sidebar «دعم لفين رايد» (TAS-3545)', () => {
  const support: NavItem = { id: '9', key: 'ride-support', title: 'المفقودات والشكاوى', icon: 'message', link: '/d3/ride/support', group: null, platform: 'ride' };

  it('adds the tickets page before the support entry for admins who can read tickets', () => {
    const items = withRideTickets(support, true);
    expect(items.map(i => i.link)).toEqual(['/d3/ride/tickets', '/d3/ride/support']);
    expect(items[0].translationKey).toBe('d3.ride.nav.pages.tickets');
    expect(items[0].platform).toBe('ride');
    expect(items[1]).toBe(support);
  });

  it('leaves the support entry alone otherwise', () => {
    expect(withRideTickets(support, false)).toEqual([support]);
  });

  it('needs a merchant tickets view permission (any of its names)', () => {
    expect(canReadMerchantTickets(['MerchantTickets.View'])).toBeTrue();
    expect(canReadMerchantTickets(['HostTickets.ViewAll'])).toBeTrue();
    expect(canReadMerchantTickets(['RideSupport.View', 'MerchantTickets.Reply'])).toBeFalse();
    expect(canReadMerchantTickets(null)).toBeFalse();
  });
});
