import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComplaintService } from './complaint.service';
import { environment } from 'src/environments/environment';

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
