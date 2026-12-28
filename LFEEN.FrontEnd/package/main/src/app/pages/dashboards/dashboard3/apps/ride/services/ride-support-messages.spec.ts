import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from 'src/environments/environment';
import { RideSupportPage, RideSupportThread } from '../interfaces/ride-support.model';
import { parseRideSupportError } from '../utils/ride-support-errors';
import { toSupportCounts, toSupportPage, toSupportThread } from '../utils/ride-support-normalize';
import { RIDE_SUPPORT_LOCAL_DATA, RideSupportHttpService, RideSupportLocalService } from './ride-support.service';

/** TAS-3818: a support case's conversation (relay api/admin/ride/support-cases/{caseId}/messages…). */

const WAIT = 300;

describe('Lost items & complaints: local sample data (TAS-3818)', () => {
  it('is off, so the pages always read the relay and a commit never ships the sample', () => {
    expect(RIDE_SUPPORT_LOCAL_DATA).toBeFalse();
  });
});

describe('RideSupportHttpService: the case conversation (TAS-3818)', () => {
  let http: HttpTestingController;
  let api: RideSupportHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride/support-cases`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideSupportHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideSupportHttpService);
  });

  afterEach(() => http.verify());

  it('the list sends awaitingReply=true only when asked', () => {
    api.list({ status: 'all', kind: 'all', pageNumber: 1, pageSize: 20, awaitingReply: true }).subscribe();
    const on = http.expectOne((r) => r.url === base);
    expect(on.request.params.get('awaitingReply')).toBe('true');
    expect(on.request.params.get('status')).toBe('all');
    on.flush({ items: [], counts: { awaitingReply: 2 } });

    api.list({ status: 'all', kind: 'all', pageNumber: 1, pageSize: 20, awaitingReply: false }).subscribe();
    const off = http.expectOne((r) => r.url === base);
    expect(off.request.params.has('awaitingReply')).toBeFalse();
    off.flush({ items: [] });
  });

  it('reads the conversation with a GET, URL-encoding the id', () => {
    let thread: RideSupportThread | undefined;
    api.messages('a/b').subscribe((t) => (thread = t));
    const req = http.expectOne(`${base}/a%2Fb/messages`);
    expect(req.request.method).toBe('GET');
    req.flush({
      caseId: 'a/b', canSend: true,
      messages: [{ messageId: 'm1', senderKey: 'reporter', senderName: null, text: 'معي صورة', hasPhoto: false, sentAtUtc: '2026-12-22T10:00:00Z' }],
    });
    expect(thread!.canSend).toBeTrue();
    expect(thread!.messages[0].text).toBe('معي صورة');
  });

  it('sends a text reply as { text, clientMessageId }', () => {
    api.sendText('c1', 'تم التواصل مع الكابتن', 'id-1').subscribe();
    const req = http.expectOne(`${base}/c1/messages`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ text: 'تم التواصل مع الكابتن', clientMessageId: 'id-1' });
    req.flush({ success: true });
  });

  it('sends a photo as multipart: file + clientMessageId, with no Content-Type set by hand', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'bag.png', { type: 'image/png' });
    api.sendPhoto('c1', file, 'id-2').subscribe();
    const req = http.expectOne(`${base}/c1/photos`);
    expect(req.request.method).toBe('POST');
    const body = req.request.body as FormData;
    expect(body instanceof FormData).toBeTrue();
    expect((body.get('file') as File).name).toBe('bag.png');
    expect(body.get('clientMessageId')).toBe('id-2');
    expect(req.request.headers.has('Content-Type')).toBeFalse();
    req.flush({ success: true });
  });

  it('reads a photo as a blob through the relay', () => {
    api.photo('c1', 'm/9').subscribe();
    const req = http.expectOne(`${base}/c1/messages/m%2F9/photo`);
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['x'], { type: 'image/png' }));
  });
});

describe('ride-support-normalize: the conversation (TAS-3818)', () => {
  it('keeps the messages oldest first; a support name stays, a reporter name never shows', () => {
    const t = toSupportThread({
      data: {
        canSend: true,
        messages: [
          { messageId: 'b', senderKey: 'support', senderName: 'منى', text: 'تم', sentAtUtc: '2026-12-22T10:05:00Z' },
          { messageId: 'a', senderKey: 'reporter', senderName: 'خطأ', text: 'مرحبًا', hasPhoto: true, sentAtUtc: '2026-12-22T10:00:00Z' },
          { senderKey: 'reporter', text: 'no id' },
        ],
      },
    }, 'c1');
    expect(t.caseId).toBe('c1');
    expect(t.messages.map((m) => m.messageId)).toEqual(['a', 'b']);
    expect(t.messages[0].senderName).toBeNull();
    expect(t.messages[0].hasPhoto).toBeTrue();
    expect(t.messages[1].senderName).toBe('منى');
  });

  it('an empty or odd answer reads as no messages and no sending', () => {
    expect(toSupportThread(null, 'c9')).toEqual({ caseId: 'c9', canSend: false, messages: [] });
  });

  it('reads the waiting fields on a case; an older relay reads as nothing waiting', () => {
    const page = toSupportPage({ items: [
      { caseId: 'c1', messagesCount: 3, lastMessageAtUtc: '2026-12-23T10:05:00Z', lastMessageSenderKey: 'Reporter',
        awaitingSupportReply: true, unansweredMessagesCount: 2, awaitingReplySinceUtc: '2026-12-23T10:04:00Z' },
      { caseId: 'c2' },
    ], counts: { awaitingReply: '2' } }, { pageNumber: 1, pageSize: 20 });
    const [a, b] = page.items;
    expect(a.awaitingSupportReply).toBeTrue();
    expect(a.unansweredMessagesCount).toBe(2);
    expect(a.lastMessageSenderKey).toBe('reporter');
    expect(a.messagesCount).toBe(3);
    expect(b.awaitingSupportReply).toBeFalse();
    expect(b.unansweredMessagesCount).toBe(0);
    expect(page.counts.awaitingReply).toBe(2);
    expect(toSupportCounts({ open: 1 }).awaitingReply).toBeNull();
  });
});

describe('parseRideSupportError: the conversation (TAS-3818)', () => {
  const err = (status: number, errorCode: string) => new HttpErrorResponse({ status, error: { success: false, errorCode, message: 'رسالة' } });

  it('maps each refusal to where it shows', () => {
    expect(parseRideSupportError(err(400, 'TRIP_SUPPORT_MESSAGE_REQUIRED')).target).toBe('message');
    expect(parseRideSupportError(err(400, 'TRIP_SUPPORT_MESSAGE_TOO_LONG')).target).toBe('message');
    expect(parseRideSupportError(err(400, 'TRIP_SUPPORT_MESSAGE_PHOTO_INVALID')).target).toBe('photo');
    expect(parseRideSupportError(err(409, 'TRIP_SUPPORT_MESSAGE_LIMIT')).target).toBe('limit');
    expect(parseRideSupportError(err(409, 'TRIP_SUPPORT_CASE_CLOSED')).target).toBe('closed');
    expect(parseRideSupportError(err(409, 'TRIP_SUPPORT_MESSAGE_LIMIT')).apiMessage).toBe('رسالة');
  });
});

describe('RideSupportLocalService: the conversation (TAS-3818)', () => {
  let api: RideSupportLocalService;
  beforeEach(() => (api = new RideSupportLocalService()));

  function list(awaitingReply = false): RideSupportPage {
    let page: RideSupportPage | undefined;
    api.list({ status: 'all', kind: 'all', pageNumber: 1, pageSize: 50, awaitingReply }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!;
  }

  function thread(caseId: string): RideSupportThread {
    let t: RideSupportThread | undefined;
    api.messages(caseId).subscribe((x) => (t = x));
    tick(WAIT);
    return t!;
  }

  it('the waiting filter keeps only open cases whose reporter wrote last, and counts them', fakeAsync(() => {
    const all = list();
    const waiting = list(true);
    expect(waiting.items.length).toBe(all.counts.awaitingReply!);
    expect(waiting.items.length).toBeGreaterThan(0);
    expect(waiting.items.every((c) => c.awaitingSupportReply && c.statusKey !== 'resolved' && c.lastMessageSenderKey === 'reporter')).toBeTrue();
    // The other filters and counts don't move.
    expect(all.items.length).toBe(6);
    expect(all.counts.open).toBe(4);
  }));

  it('a reply clears "waiting for your reply"', fakeAsync(() => {
    const c = list(true).items[0];
    const before = list(true).items.length;
    api.sendText(c.caseId, 'نتابع طلبك الآن.', 'id-a').subscribe();
    tick(WAIT);
    expect(list(true).items.length).toBe(before - 1);
    const t = thread(c.caseId);
    expect(t.messages[t.messages.length - 1].senderKey).toBe('support');
    expect(t.messages[t.messages.length - 1].text).toBe('نتابع طلبك الآن.');
  }));

  it('the same clientMessageId twice is one message', fakeAsync(() => {
    const c = list(true).items[0];
    const count = thread(c.caseId).messages.length;
    api.sendText(c.caseId, 'رد واحد', 'same-id').subscribe();
    tick(WAIT);
    api.sendText(c.caseId, 'رد واحد', 'same-id').subscribe();
    tick(WAIT);
    expect(thread(c.caseId).messages.length).toBe(count + 1);
  }));

  it('refuses an empty or too long text, a non-image or a big photo, and a closed case', fakeAsync(() => {
    const open = list().items.find((c) => c.statusKey === 'open')!;
    const closed = list().items.find((c) => c.statusKey === 'resolved')!;
    const got: Record<string, any> = {};
    api.sendText(open.caseId, '   ', 'x1').subscribe({ error: (e) => (got['empty'] = e) });
    api.sendText(open.caseId, 'x'.repeat(1001), 'x2').subscribe({ error: (e) => (got['long'] = e) });
    api.sendPhoto(open.caseId, new Blob(['pdf'], { type: 'application/pdf' }), 'x3').subscribe({ error: (e) => (got['type'] = e) });
    api.sendPhoto(open.caseId, new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/png' }), 'x4').subscribe({ error: (e) => (got['big'] = e) });
    api.sendText(closed.caseId, 'مرحبًا', 'x5').subscribe({ error: (e) => (got['closed'] = e) });
    api.sendText('nope', 'مرحبًا', 'x6').subscribe({ error: (e) => (got['missing'] = e) });
    tick(WAIT);
    expect(got['empty'].error.errorCode).toBe('TRIP_SUPPORT_MESSAGE_REQUIRED');
    expect(got['long'].error.errorCode).toBe('TRIP_SUPPORT_MESSAGE_TOO_LONG');
    expect(got['type'].error.errorCode).toBe('TRIP_SUPPORT_MESSAGE_PHOTO_INVALID');
    expect(got['big'].error.errorCode).toBe('TRIP_SUPPORT_MESSAGE_PHOTO_INVALID');
    expect(got['closed'].status).toBe(409);
    expect(got['closed'].error.errorCode).toBe('TRIP_SUPPORT_CASE_CLOSED');
    expect(got['missing'].status).toBe(404);
  }));

  it('a closed case reads with canSend = false; a photo reply can be read back', fakeAsync(() => {
    const closed = list().items.find((c) => c.statusKey === 'resolved')!;
    expect(thread(closed.caseId).canSend).toBeFalse();

    const open = list().items.find((c) => c.statusKey === 'open')!;
    api.sendPhoto(open.caseId, new Blob(['img'], { type: 'image/png' }), 'p-1').subscribe();
    tick(WAIT);
    const msgs = thread(open.caseId).messages;
    const last = msgs[msgs.length - 1];
    expect(last.hasPhoto).toBeTrue();
    let blob: Blob | undefined;
    api.photo(open.caseId, last.messageId).subscribe((b) => (blob = b));
    expect(blob!.type).toBe('image/png');
  }));
});
