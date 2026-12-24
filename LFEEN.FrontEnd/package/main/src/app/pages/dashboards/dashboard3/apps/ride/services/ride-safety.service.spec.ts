import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from 'src/environments/environment';
import { RideSafetyDetail, RideSafetyIncident, RideSafetyPage } from '../interfaces/ride-safety.model';
import { parseRideSafetyError } from '../utils/ride-safety-errors';
import { shortRef, toSafetyDetail, toSafetyPage } from '../utils/ride-safety-normalize';
import { RideSafetyHttpService, RideSafetyLocalService, sortIncidents } from './ride-safety.service';

const WAIT = 300;

describe('RideSafetyHttpService (TAS-3659)', () => {
  let http: HttpTestingController;
  let api: RideSafetyHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride/safety-incidents`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideSafetyHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideSafetyHttpService);
  });

  afterEach(() => http.verify());

  it('asks the list with the status filter and the page', () => {
    let page: RideSafetyPage | undefined;
    api.list({ status: 'open', pageNumber: 2, pageSize: 20 }).subscribe((p) => (page = p));
    const req = http.expectOne((r) => r.url === base);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('status')).toBe('open');
    expect(req.request.params.get('pageNumber')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('20');
    req.flush({ items: [{ incidentId: 'i1', tripId: 't1', statusKey: 'open', reporterRole: 'rider', reporterName: 'أحمد' }], counts: { open: 1, acknowledged: 0 } });
    expect(page!.items[0].incidentId).toBe('i1');
    expect(page!.counts.open).toBe(1);
  });

  it('reads one report, URL-encoding its id', () => {
    api.get('a/b').subscribe();
    const req = http.expectOne(`${base}/a%2Fb`);
    expect(req.request.method).toBe('GET');
    req.flush({ incident: { incidentId: 'a/b', tripId: 't1', statusKey: 'open' }, events: [] });
  });

  it('acknowledges with a POST and closes with { outcome, note }', () => {
    api.acknowledge('i1').subscribe();
    const ack = http.expectOne(`${base}/i1/acknowledge`);
    expect(ack.request.method).toBe('POST');
    ack.flush({ success: true });

    api.resolve('i1', 'false_alarm', 'ضغط بالخطأ').subscribe();
    const res = http.expectOne(`${base}/i1/resolve`);
    expect(res.request.method).toBe('POST');
    expect(res.request.body).toEqual({ outcome: 'false_alarm', note: 'ضغط بالخطأ' });
    res.flush({ success: true });
  });
});

describe('RideSafetyLocalService (TAS-3659)', () => {
  let api: RideSafetyLocalService;
  beforeEach(() => (api = new RideSafetyLocalService()));

  function firstWith(status: string): RideSafetyIncident {
    let page: RideSafetyPage | undefined;
    api.list({ status: 'all', pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find((i) => i.statusKey === status)!;
  }

  it('active = open + acknowledged, open first and the oldest open on top; counts cover everything', fakeAsync(() => {
    let page: RideSafetyPage | undefined;
    api.list({ status: 'active', pageNumber: 1, pageSize: 20 }).subscribe((p) => (page = p));
    tick(WAIT);
    const statuses = page!.items.map((i) => i.statusKey);
    expect(statuses).not.toContain('resolved');
    expect(statuses.indexOf('acknowledged')).toBeGreaterThan(statuses.lastIndexOf('open'));
    const open = page!.items.filter((i) => i.statusKey === 'open');
    expect(Date.parse(open[0].reportedAtUtc!)).toBeLessThan(Date.parse(open[1].reportedAtUtc!));
    expect(page!.counts.open).toBe(2);
    expect(page!.counts.oldestOpenReportedAtUtc).toBe(open[0].reportedAtUtc);
  }));

  it('refuses an unknown filter like the relay', fakeAsync(() => {
    let error: HttpErrorResponse | undefined;
    api.list({ status: 'nope' as never, pageNumber: 1, pageSize: 20 }).subscribe({ error: (e) => (error = e) });
    tick(WAIT);
    expect(error?.status).toBe(400);
    expect(parseRideSafetyError(error).target).toBe('filter');
  }));

  it('acknowledging stops the alerts and records who; doing it again changes nothing', fakeAsync(() => {
    const open = firstWith('open');
    api.acknowledge(open.incidentId).subscribe();
    tick(WAIT);
    api.acknowledge(open.incidentId).subscribe();
    tick(WAIT);
    let d: RideSafetyDetail | undefined;
    api.get(open.incidentId).subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.incident.statusKey).toBe('acknowledged');
    expect(d!.incident.nextAlertAtUtc).toBeNull();
    expect(d!.events.filter((e) => e.kind === 'acknowledged').length).toBe(1);
    expect(d!.canAcknowledge).toBeFalse();
    expect(d!.canResolve).toBeTrue();
  }));

  it('closing checks outcome and note first, acknowledges an open report, then refuses a second close', fakeAsync(() => {
    const open = firstWith('open');
    const errorOf = (outcome: string, note: string) => {
      let e: unknown;
      api.resolve(open.incidentId, outcome, note).subscribe({ error: (x) => (e = x) });
      tick(WAIT);
      return e ? parseRideSafetyError(e) : null;
    };
    expect(errorOf('nope', 'x')?.errorCode).toBe('SAFETY_INCIDENT_OUTCOME_INVALID');
    expect(errorOf('false_alarm', '   ')?.errorCode).toBe('SAFETY_INCIDENT_NOTE_REQUIRED');
    expect(errorOf('false_alarm', 'x'.repeat(1001))?.errorCode).toBe('SAFETY_INCIDENT_NOTE_TOO_LONG');
    expect(errorOf('handled_by_support', 'تواصلنا مع الراكب')).toBeNull();

    let d: RideSafetyDetail | undefined;
    api.get(open.incidentId).subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.incident.statusKey).toBe('resolved');
    expect(d!.incident.acknowledgedAtUtc).not.toBeNull();
    expect(d!.resolutionNote).toBe('تواصلنا مع الراكب');
    expect(d!.events.map((e) => e.kind).slice(-2)).toEqual(['acknowledged', 'resolved']);

    const again = errorOf('other', 'مرة أخرى');
    expect(again?.errorCode).toBe('SAFETY_INCIDENT_ALREADY_RESOLVED');
    expect(again?.target).toBe('resolved');
  }));
});

describe('ride-safety normalize (TAS-3659)', () => {
  it('reads a page defensively, wrapped in { data } or not', () => {
    const raw = { items: [{ id: 'i1', status: 'ACKNOWLEDGED', pressCount: '3', latitude: '24.7' }, { nothing: true }], counts: { open: 2 } };
    for (const answer of [raw, { success: true, data: raw }]) {
      const page = toSafetyPage(answer, { pageNumber: 1, pageSize: 20 });
      expect(page.items.length).toBe(1);
      expect(page.items[0].incidentId).toBe('i1');
      expect(page.items[0].statusKey).toBe('acknowledged');
      expect(page.items[0].pressCount).toBe(3);
      expect(page.items[0].latitude).toBe(24.7);
      expect(page.counts).toEqual({ open: 2, acknowledged: 0, oldestOpenReportedAtUtc: null });
      expect(page.totalPages).toBe(1);
    }
  });

  it('sorts the history oldest first, keeps the new kinds, and falls back to the guide\'s outcomes', () => {
    const d = toSafetyDetail({
      incident: { incidentId: 'i1', tripId: 't1', statusKey: 'open' },
      events: [
        { kind: 'trip_ended_by_driver', actor: 'driver', note: 'rider_threat', occurredAtUtc: '2026-12-22T10:05:00Z' },
        { kind: 'reported', actor: 'rider', occurredAtUtc: '2026-12-22T10:00:00Z' },
        { kind: 'information_added', actor: 'rider', note: 'غيّر المسار', occurredAtUtc: '2026-12-22T10:02:00Z' },
      ],
      canAcknowledge: true,
      trip: { trip: { tripId: 't1', statusKey: 'in_progress' }, canEndForEmergency: true },
    }, 'i1');
    expect(d.events.map((e) => e.kind)).toEqual(['reported', 'information_added', 'trip_ended_by_driver']);
    expect(d.events[1].note).toBe('غيّر المسار');
    expect(d.canAcknowledge).toBeTrue();
    expect(d.canResolve).toBeFalse();
    expect(d.outcomes).toEqual(['false_alarm', 'handled_by_support', 'emergency_services_called', 'trip_ended', 'other']);
    expect(d.trip?.canEndForEmergency).toBeTrue();
    expect(d.trip?.trip.statusKey).toBe('in_progress');
  });

  it('a detail without a trip still opens', () => {
    const d = toSafetyDetail({ incident: { incidentId: 'i1' } }, 'i1');
    expect(d.trip).toBeNull();
    expect(d.incident.statusKey).toBe('open');
  });

  it('short reference = first 8 characters of the id, upper case', () => {
    expect(shortRef('7f3a2c10-5b4e-4a8e')).toBe('7F3A2C10');
    expect(shortRef(null)).toBe('');
  });

  it('sortIncidents: open oldest first, then the rest newest first', () => {
    const i = (id: string, statusKey: RideSafetyIncident['statusKey'], at: string) => ({ incidentId: id, statusKey, reportedAtUtc: at } as RideSafetyIncident);
    const sorted = sortIncidents([
      i('r-old', 'resolved', '2026-12-22T08:00:00Z'), i('o-new', 'open', '2026-12-22T10:05:00Z'),
      i('a', 'acknowledged', '2026-12-22T09:00:00Z'), i('o-old', 'open', '2026-12-22T10:00:00Z'),
    ]);
    expect(sorted.map((x) => x.incidentId)).toEqual(['o-old', 'o-new', 'a', 'r-old']);
  });
});

describe('parseRideSafetyError (TAS-3659)', () => {
  const err = (status: number, errorCode?: string) => new HttpErrorResponse({ status, error: errorCode ? { errorCode } : null });

  it('maps the guide\'s codes to where they show', () => {
    expect(parseRideSafetyError(err(400, 'SAFETY_INCIDENT_OUTCOME_INVALID')).target).toBe('outcome');
    expect(parseRideSafetyError(err(400, 'SAFETY_INCIDENT_NOTE_REQUIRED')).target).toBe('note');
    expect(parseRideSafetyError(err(400, 'SAFETY_INCIDENT_NOTE_TOO_LONG')).target).toBe('note');
    expect(parseRideSafetyError(err(409, 'SAFETY_INCIDENT_ALREADY_RESOLVED')).target).toBe('resolved');
    expect(parseRideSafetyError(err(400, 'SAFETY_INCIDENT_FILTER_INVALID')).target).toBe('filter');
    expect(parseRideSafetyError(err(503, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
  });

  it('falls back on the HTTP status', () => {
    expect(parseRideSafetyError(err(403)).target).toBe('forbidden');
    expect(parseRideSafetyError(err(404)).target).toBe('notFound');
    expect(parseRideSafetyError(err(0)).messageKey).toBe('d3.ride.safety.errors.network');
    expect(parseRideSafetyError(err(500)).messageKey).toBe('d3.ride.safety.errors.general');
  });
});
