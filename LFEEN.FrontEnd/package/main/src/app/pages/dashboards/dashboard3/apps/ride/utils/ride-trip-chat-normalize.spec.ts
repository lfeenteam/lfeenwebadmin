import { HttpErrorResponse } from '@angular/common/http';
import { toChatReportsPage, toTripChat } from './ride-trip-chat-normalize';
import { parseRideTripChatError } from './ride-trip-chat-errors';

describe('ride-trip-chat-normalize (TAS-3664)', () => {
  it('reads the guide\'s chat answer: one conversation per captain, messages oldest first, reported marked', () => {
    const chat = toTripChat({
      tripId: 't1', openReports: 1, hasSafetyIncident: false,
      conversations: [
        { driverId: 'd1', messages: [
          { messageId: 'm2', senderRole: 'driver', kind: 'text', text: 'ثانية', sentAtUtc: '2026-12-20T18:05:00Z', reportsCount: 1 },
          { messageId: 'm1', senderRole: 'rider', kind: 'quick_reply', text: 'وصلت إلى نقطة الالتقاء', quickReplyKey: 'arrived', sentAtUtc: '2026-12-20T18:00:00Z' },
        ] },
        { driverId: 'd2', messages: [{ messageId: 'm3', senderRole: 'DRIVER', kind: 'photo', hasPhoto: true, photoPath: 'x.jpg' }] },
      ],
    }, 't1');
    expect(chat.openReports).toBe(1);
    expect(chat.conversations.length).toBe(2);
    expect(chat.conversations[0].messages.map((m) => m.messageId)).toEqual(['m1', 'm2']);
    expect(chat.conversations[0].messages[0].kind).toBe('quick_reply');
    expect(chat.conversations[0].messages[1].reportsCount).toBe(1);
    expect(chat.conversations[1].messages[0].senderRole).toBe('driver');
    expect(chat.conversations[1].messages[0].hasPhoto).toBeTrue();
  });

  it('never breaks on a missing or wrapped answer', () => {
    expect(toTripChat(null, 't9')).toEqual({ tripId: 't9', openReports: 0, hasSafetyIncident: false, conversations: [] });
    expect(toTripChat({ data: { conversations: [{ driverId: 'd', messages: [{ id: 'm' }] }] } }, 't9').conversations[0].messages[0].messageId).toBe('m');
  });

  it('reads the reports page with its counts and paging', () => {
    const page = toChatReportsPage({
      items: [
        { reportId: 'r1', tripId: 't1', messageId: 'm1', reasonKey: 'abusive', reasonText: 'ألفاظ مسيئة', reporterRole: 'rider', statusKey: 'open', messageSenderRole: 'driver', messageKind: 'text', messageText: 'نص' },
        { reportId: 'r2', statusKey: 'reviewed', reviewedBy: 'منى' },
        { nothing: true },
      ],
      total: 45, page: 2, pageSize: 20, counts: { open: 3, reviewed: 42 },
    }, { status: 'all', page: 1, pageSize: 20 });
    expect(page.items.length).toBe(2);
    expect(page.items[0].reasonText).toBe('ألفاظ مسيئة');
    expect(page.items[1].statusKey).toBe('reviewed');
    expect(page.items[1].reasonKey).toBe('other');
    expect(page.page).toBe(2);
    expect(page.totalPages).toBe(3);
    expect(page.counts).toEqual({ open: 3, reviewed: 42 });
  });
});

describe('parseRideTripChatError (TAS-3664)', () => {
  const err = (status: number, errorCode?: string) => new HttpErrorResponse({ status, error: errorCode ? { errorCode } : null });

  it('tells a private chat apart from a missing permission', () => {
    expect(parseRideTripChatError(err(403, 'TRIP_CHAT_ADMIN_NOT_ALLOWED')).target).toBe('private');
    expect(parseRideTripChatError(err(403)).target).toBe('forbidden');
  });

  it('maps the guide\'s codes', () => {
    expect(parseRideTripChatError(err(400, 'TRIP_CHAT_REPORT_NOTE_TOO_LONG')).target).toBe('note');
    expect(parseRideTripChatError(err(400, 'TRIP_CHAT_FILTER_INVALID')).target).toBe('filter');
    expect(parseRideTripChatError(err(404, 'TRIP_CHAT_REPORT_NOT_FOUND')).messageKey).toBe('d3.ride.trips.chat.errors.reportNotFound');
    expect(parseRideTripChatError(err(404, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
    expect(parseRideTripChatError(err(0)).messageKey).toBe('d3.ride.trips.chat.errors.network');
    expect(parseRideTripChatError(new Error('x')).target).toBe('general');
  });
});
