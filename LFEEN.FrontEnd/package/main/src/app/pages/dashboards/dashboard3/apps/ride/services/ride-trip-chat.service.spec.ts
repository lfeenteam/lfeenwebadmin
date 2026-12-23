import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from 'src/environments/environment';
import { RideChatReportsPage, RideTripChat } from '../interfaces/ride-trip-chat.model';
import { RideTripChatHttpService } from './ride-trip-chat.service';
import { RideTripChatLocalService } from './ride-trip-chat.testing';

describe('RideTripChatHttpService (TAS-3664)', () => {
  let http: HttpTestingController;
  let api: RideTripChatHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideTripChatHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideTripChatHttpService);
  });

  afterEach(() => http.verify());

  it('reads a trip chat from the relay (id encoded)', () => {
    let chat: RideTripChat | undefined;
    api.chat('a/b').subscribe((c) => (chat = c));
    http.expectOne(`${base}/trips/a%2Fb/chat`).flush({ tripId: 'a/b', conversations: [] });
    expect(chat?.tripId).toBe('a/b');
  });

  it('reads a photo through the relay, never Ride\'s photoPath', () => {
    api.photo('t1', 'm1').subscribe();
    const req = http.expectOne(`${base}/trips/t1/chat/messages/m1/photo`);
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['x']));
  });

  it('sends the reports filter and paging the guide lists', () => {
    let page: RideChatReportsPage | undefined;
    api.reports({ status: 'reviewed', page: 2, pageSize: 20 }).subscribe((p) => (page = p));
    const req = http.expectOne((r) => r.url === `${base}/trip-chat-reports`);
    expect(req.request.params.get('status')).toBe('reviewed');
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('20');
    req.flush({ items: [], total: 0, counts: { open: 4, reviewed: 0 } });
    expect(page?.counts.open).toBe(4);
  });

  it('reviews with the note trimmed, or null when empty', () => {
    api.review('r/1', '  تم التنبيه  ').subscribe();
    const req = http.expectOne(`${base}/trip-chat-reports/r%2F1/review`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ note: 'تم التنبيه' });
    req.flush({});

    api.review('r2', '   ').subscribe();
    expect(http.expectOne(`${base}/trip-chat-reports/r2/review`).request.body).toEqual({ note: null });
  });
});

describe('RideTripChatLocalService (TAS-3664)', () => {
  const WAIT = 300;

  it('answers 403 TRIP_CHAT_ADMIN_NOT_ALLOWED for a trip with no report and no SOS', fakeAsync(() => {
    const api = new RideTripChatLocalService();
    let error: HttpErrorResponse | undefined;
    api.chat(RideTripChatLocalService.PRIVATE_TRIP).subscribe({ error: (e) => (error = e) });
    tick(WAIT);
    expect(error?.status).toBe(403);
    expect(error?.error?.errorCode).toBe('TRIP_CHAT_ADMIN_NOT_ALLOWED');
  }));

  it('lists open reports oldest first, and a review moves the report to reviewed (a second leaves it)', fakeAsync(() => {
    const api = new RideTripChatLocalService();
    let page: RideChatReportsPage | undefined;
    api.reports({ status: 'open', page: 1, pageSize: 20 }).subscribe((p) => (page = p));
    tick(WAIT);
    const open = page!.items;
    const times = open.map((r) => Date.parse(r.reportedAtUtc!));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    const before = page!.counts;

    api.review(open[0].reportId, 'ملاحظة').subscribe();
    tick(WAIT);
    api.review(open[0].reportId, 'أخرى').subscribe();
    tick(WAIT);
    api.reports({ status: 'reviewed', page: 1, pageSize: 20 }).subscribe((p) => (page = p));
    tick(WAIT);
    expect(page!.counts.open).toBe(before.open - 1);
    expect(page!.items.find((r) => r.reportId === open[0].reportId)?.reviewNote).toBe('ملاحظة');
  }));

  it('keeps its sample whole: every report sits on a marked message of its trip\'s chat, after it was sent', fakeAsync(() => {
    const api = new RideTripChatLocalService();
    let page: RideChatReportsPage | undefined;
    api.reports({ status: 'all', page: 1, pageSize: 100 }).subscribe((p) => (page = p));
    tick(WAIT);
    expect(page!.counts).toEqual({ open: 23, reviewed: 5 });
    expect(new Set(page!.items.map((r) => r.reasonKey))).toEqual(new Set(['abusive', 'harassment', 'spam', 'other']));
    const chats = new Map<string, RideTripChat>();
    for (const tripId of new Set(page!.items.map((r) => r.tripId))) {
      api.chat(tripId).subscribe((c) => chats.set(tripId, c));
    }
    tick(WAIT);
    for (const r of page!.items) {
      const chat = chats.get(r.tripId)!;
      const m = chat.conversations.flatMap((c) => c.messages).find((x) => x.messageId === r.messageId);
      expect(m?.reportsCount).withContext(r.reportId).toBeGreaterThan(0);
      expect(m?.senderRole).withContext(r.reportId).toBe(r.messageSenderRole);
      expect(r.reporterRole).withContext(r.reportId).not.toBe(r.messageSenderRole);
      expect(Date.parse(r.reportedAtUtc!)).withContext(r.reportId).toBeGreaterThan(Date.parse(m!.sentAtUtc!));
      expect(chat.openReports).toBe(page!.items.filter((x) => x.tripId === r.tripId && x.statusKey === 'open').length);
    }
  }));

  it('refuses a note over 500 characters and an unknown report', fakeAsync(() => {
    const api = new RideTripChatLocalService();
    const codes: string[] = [];
    api.review('r-6-1', 'x'.repeat(501)).subscribe({ error: (e) => codes.push(e.error.errorCode) });
    api.review('nope', '').subscribe({ error: (e) => codes.push(e.error.errorCode) });
    tick(WAIT);
    expect(codes).toEqual(['TRIP_CHAT_REPORT_NOTE_TOO_LONG', 'TRIP_CHAT_REPORT_NOT_FOUND']);
  }));
});
