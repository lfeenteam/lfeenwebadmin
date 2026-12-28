import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { RideApprovalsBadgeService, pendingApprovals } from './ride-approvals-badge.service';

/** TAS-3829: the count on «طلبات الاعتماد» in the sidebar. */
describe('RideApprovalsBadgeService (TAS-3829)', () => {
  let service: RideApprovalsBadgeService;
  let http: HttpTestingController;

  const isList = (r: { method: string; url: string }) => r.method === 'GET' && /\/api\/admin\/ride\/drivers$/.test(r.url);

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(RideApprovalsBadgeService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    service.setActive(false);
    http.verify();
  });

  it('adds pending review + renewals + car requests, and nothing else', () => {
    expect(pendingApprovals({
      pending_review: 12, rejected: 7, renewal_pending: 3, vehicle_change_pending: 4, onboarding: 21, approved: 140, all: 194,
    })).toBe(19);
    expect(pendingApprovals({ renewal_pending: 1 })).toBe(1);
    expect(pendingApprovals(null)).toBe(0);
    expect(pendingApprovals({ pending_review: -2, renewal_pending: null })).toBe(0);
  });

  it('asks one row of the list (no search) and shows the sum', fakeAsync(() => {
    service.setActive(true);
    tick(300);
    const req = http.expectOne(isList);
    expect(req.request.params.get('pageSize')).toBe('1');
    expect(req.request.params.has('search')).toBeFalse();
    req.flush({ items: [], totalCount: 0, counts: { pending_review: 0, renewal_pending: 1, vehicle_change_pending: 0, onboarding: 1 } });
    expect(service.count()).toBe(1);
    discardPeriodicTasks(); // the poll
  }));

  it('accepts the statusCounts shape too', fakeAsync(() => {
    service.setActive(true);
    tick(300);
    http.expectOne(isList).flush({ items: [], statusCounts: [{ status: 'pending_review', count: 2 }, { status: 'vehicle_change_pending', count: 4 }] });
    expect(service.count()).toBe(6);
    discardPeriodicTasks(); // the poll
  }));

  it('shows nothing while the relay sends no counts', fakeAsync(() => {
    service.setActive(true);
    tick(300);
    http.expectOne(isList).flush({ items: [], totalCount: 0 });
    expect(service.count()).toBe(0);
    discardPeriodicTasks(); // the poll
  }));

  it('no RideDrivers.View (403): no number', fakeAsync(() => {
    service.accept({ pending_review: 5 }); // not shown yet: ignored
    expect(service.count()).toBe(0);
    service.setActive(true);
    service.accept({ pending_review: 5 });
    expect(service.count()).toBe(5);
    tick(300);
    http.expectOne(isList).flush({}, { status: 403, statusText: 'Forbidden' });
    expect(service.count()).toBe(0);
    discardPeriodicTasks(); // the poll
  }));

  it('a passing failure keeps the last number', fakeAsync(() => {
    service.setActive(true);
    tick(300);
    http.expectOne(isList).flush({ counts: { pending_review: 3 } });
    service.refresh(true);
    tick(300);
    http.expectOne(isList).flush({}, { status: 500, statusText: 'Server Error' });
    expect(service.count()).toBe(3);
    discardPeriodicTasks(); // the poll
  }));

  it('a decision re-reads at once; a navigation only when stale', fakeAsync(() => {
    service.setActive(true);
    tick(300);
    http.expectOne(isList).flush({ counts: { vehicle_change_pending: 1 } });
    expect(service.count()).toBe(1);

    service.refresh(); // navigation right after: fresh, no request
    tick(300);
    http.expectNone(isList);

    service.refresh(true); // approved / rejected / cancelled: one less
    tick(300);
    http.expectOne(isList).flush({ counts: { vehicle_change_pending: 0 } });
    expect(service.count()).toBe(0);
    discardPeriodicTasks(); // the poll
  }));

  it('hidden entry (another platform, signed out): no request and no number', fakeAsync(() => {
    service.setActive(false);
    service.refresh(true);
    tick(300);
    http.expectNone(isList);
    service.setActive(true);
    service.accept({ pending_review: 2 });
    service.setActive(false);
    expect(service.count()).toBe(0);
    tick(300);
    http.match(isList).forEach((r) => r.flush({ counts: { pending_review: 9 } }));
    expect(service.count()).toBe(0); // an answer after hiding is dropped
    discardPeriodicTasks(); // the poll
  }));
});
