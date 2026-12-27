import { AdminNotification } from '../../interfaces/admin-notification.model';
import { appLocale } from 'src/app/utils/locale-format.util';
import { categoryOf, iconOf, isKnownType, relativeTime, routeFor, severityOf, typesOf } from './notification-presentation';

describe('typesOf — the server filter a category tab requests (BUG-2732)', () => {
  it('sends every type grouped under the tab', () => {
    expect(typesOf('complaints').sort()).toEqual(['BookingIssueReported', 'ComplaintAssignedToYou', 'ComplaintCreated']);
    expect(typesOf('inquiries').sort()).toEqual([
      'ClientInquiryCreated', 'ContactUsRequestCreated', 'SupportTicketCreated', 'SupportTicketReplied',
    ]);
    expect(typesOf('system')).toEqual(['SystemAlert']);
  });

  it('matches categoryOf for every type and stays within the API limit of 20', () => {
    for (const category of ['complaints', 'reviews', 'inquiries', 'finance', 'system'] as const) {
      const types = typesOf(category);
      expect(types.length).toBeGreaterThan(0);
      expect(types.length).toBeLessThanOrEqual(20);
      types.forEach(type => expect(categoryOf(type)).toBe(category));
    }
  });
});

const notification = (overrides: Partial<AdminNotification>): AdminNotification => ({
  id: 'n1',
  type: 'SystemAlert',
  title: 'title',
  body: 'body',
  isRead: false,
  readAt: null,
  createdAt: '2026-11-28T10:00:00+02:00',
  referenceId: null,
  referenceType: null,
  ...overrides,
});

describe('notification presentation — MerchantSettlementDebt (BUG-2312)', () => {
  it('is a known finance error with its own icon, not the grey default bell', () => {
    expect(isKnownType('MerchantSettlementDebt')).toBeTrue();
    expect(categoryOf('MerchantSettlementDebt')).toBe('finance');
    expect(severityOf('MerchantSettlementDebt')).toBe('error');
    expect(iconOf('MerchantSettlementDebt')).toBe('cash-off');
  });

  it('opens the Merchant debts tab of Settlements filtered on the merchant', () => {
    const item = notification({
      type: 'MerchantSettlementDebt',
      referenceType: 'MerchantSettlement',
      referenceId: 'acc-42',
    });
    expect(routeFor(item)).toEqual({
      commands: ['settlements'],
      queryParams: { tab: 'debts', accountId: 'acc-42' },
    });
  });

  it('has no destination without a referenceId', () => {
    const item = notification({ type: 'MerchantSettlementDebt', referenceType: 'MerchantSettlement' });
    expect(routeFor(item)).toBeNull();
  });

  it('keeps a plain Settlement reference on the settlements list', () => {
    const item = notification({ type: 'SettlementFailed', referenceType: 'Settlement', referenceId: 's1' });
    expect(routeFor(item)).toEqual({ commands: ['settlements'] });
  });

  it('shows a stored DemoSignupCompleted under Reviews with its own icon (BUG-2876)', () => {
    expect(isKnownType('DemoSignupCompleted')).toBeTrue();
    expect(categoryOf('DemoSignupCompleted')).toBe('reviews');
    expect(severityOf('DemoSignupCompleted')).toBe('info');
    expect(iconOf('DemoSignupCompleted')).toBe('user-plus');
    const item = notification({ type: 'DemoSignupCompleted', referenceType: 'DemoInvitation', referenceId: 'd7' });
    expect(routeFor(item)).toEqual({ commands: ['demo-accounts', 'd7'] });
  });

  it('still falls back for unknown types', () => {
    expect(isKnownType('SomethingNew')).toBeFalse();
    expect(categoryOf('SomethingNew')).toBeNull();
    expect(iconOf('SomethingNew')).toBe('bell');
    expect(severityOf('SomethingNew')).toBe('neutral');
  });
});

describe('notification presentation — support inquiries (BUG-3271)', () => {
  it('opens a new client inquiry (ClientSupportSession) as that client ticket in the customers tab', () => {
    const item = notification({
      type: 'ClientInquiryCreated',
      referenceType: 'ClientSupportSession',
      referenceId: 'b31f54a6-f212-422b-a65a-646e5fbd09e9',
    });
    expect(routeFor(item)).toEqual({
      commands: ['complaints'],
      queryParams: { tab: 'customers', type: 'customer', openTicket: 'b31f54a6-f212-422b-a65a-646e5fbd09e9' },
    });
  });

  it('has no destination for a ClientSupportSession without a referenceId', () => {
    const item = notification({ type: 'ClientInquiryCreated', referenceType: 'ClientSupportSession' });
    expect(routeFor(item)).toBeNull();
  });

  it('shows a merchant reply under Inquiries with its own icon, not the grey default bell', () => {
    expect(isKnownType('SupportTicketReplied')).toBeTrue();
    expect(categoryOf('SupportTicketReplied')).toBe('inquiries');
    expect(severityOf('SupportTicketReplied')).toBe('info');
    expect(iconOf('SupportTicketReplied')).toBe('message-reply');
  });

  it('still opens a merchant reply on its ticket page', () => {
    const item = notification({ type: 'SupportTicketReplied', referenceType: 'SupportTicket', referenceId: 't9' });
    expect(routeFor(item)).toEqual({ commands: ['complaints', 't9'] });
  });
});

describe('notification presentation — booking references (BUG-3987)', () => {
  it('opens an extension with an amount due (PaymentIssueReported) on that booking\'s details', () => {
    const item = notification({
      type: 'PaymentIssueReported',
      referenceType: 'Booking',
      referenceId: '8009b217-f997-4b74-93d7-04330b5ac4b3',
    });
    expect(routeFor(item)).toEqual({
      commands: ['bookings'],
      queryParams: { booking: '8009b217-f997-4b74-93d7-04330b5ac4b3' },
    });
  });

  it('opens any other booking-linked notification on that booking too', () => {
    const item = notification({ type: 'BookingIssueReported', referenceType: 'Booking', referenceId: 'b1' });
    expect(routeFor(item)).toEqual({ commands: ['bookings'], queryParams: { booking: 'b1' } });
  });

  it('has no destination for a Booking reference without a referenceId', () => {
    const item = notification({ type: 'PaymentIssueReported', referenceType: 'Booking' });
    expect(routeFor(item)).toBeNull();
  });
});

describe('notification presentation — data migration requests (BUG-5127)', () => {
  it('shows a new «انقلولي بياناتي» request under Reviews with its own icon, not the grey default bell', () => {
    expect(isKnownType('DataMigrationRequestOpened')).toBeTrue();
    expect(categoryOf('DataMigrationRequestOpened')).toBe('reviews');
    expect(typesOf('reviews')).toContain('DataMigrationRequestOpened');
    expect(severityOf('DataMigrationRequestOpened')).toBe('warning');
    expect(iconOf('DataMigrationRequestOpened')).toBe('file-import');
  });

  it('opens the request\'s detail page', () => {
    const item = notification({
      type: 'DataMigrationRequestOpened',
      referenceType: 'DataMigrationRequest',
      referenceId: 'b66d4526-0000-4000-8000-c2989bac0001',
    });
    expect(routeFor(item)).toEqual({
      commands: ['data-migration-requests', 'b66d4526-0000-4000-8000-c2989bac0001'],
    });
  });

  it('has no destination for a DataMigrationRequest without a referenceId', () => {
    const item = notification({ type: 'DataMigrationRequestOpened', referenceType: 'DataMigrationRequest' });
    expect(routeFor(item)).toBeNull();
  });
});

describe('notification presentation — Lfeen Ride support notifications (TAS-3732, BUG-5126)', () => {
  const rideTypes = ['RideRatingDisputeOpened', 'RideSupportCaseOpened', 'RideSupportCaseReplied', 'RideChatReportOpened'];

  it('gives each its own icon, not the grey default bell', () => {
    expect(iconOf('RideRatingDisputeOpened')).toBe('scale');
    expect(severityOf('RideRatingDisputeOpened')).toBe('warning');
    expect(iconOf('RideSupportCaseOpened')).toBe('headset');
    expect(severityOf('RideSupportCaseOpened')).toBe('info');
    expect(iconOf('RideSupportCaseReplied')).toBe('message-reply');
    expect(severityOf('RideSupportCaseReplied')).toBe('info');
    expect(iconOf('RideChatReportOpened')).toBe('message-exclamation');
    expect(severityOf('RideChatReportOpened')).toBe('warning');
  });

  it('keeps them out of every tab, so no tab\'s server filter changes', () => {
    for (const type of rideTypes) {
      expect(categoryOf(type)).toBeNull();
      for (const category of ['complaints', 'reviews', 'inquiries', 'finance', 'system'] as const) {
        expect(typesOf(category)).not.toContain(type);
      }
    }
  });

  it('opens a rating dispute on its page in Lfeen Ride', () => {
    const item = notification({ type: 'RideRatingDisputeOpened', referenceType: 'TripRatingDispute', referenceId: '7091c98f' });
    expect(routeFor(item)).toEqual({ commands: ['ride', 'support', 'disputes', '7091c98f'] });
  });

  it('opens a new support case and a reply on the case page', () => {
    for (const type of ['RideSupportCaseOpened', 'RideSupportCaseReplied']) {
      const item = notification({ type, referenceType: 'TripSupportCase', referenceId: 'case-1' });
      expect(routeFor(item)).toEqual({ commands: ['ride', 'support', 'case-1'] });
    }
  });

  it('opens a chat report on the trips reports tab', () => {
    const item = notification({ type: 'RideChatReportOpened', referenceType: 'TripChatReport', referenceId: 'rep-1' });
    expect(routeFor(item)).toEqual({ commands: ['ride', 'trips', 'reports'] });
  });

  it('leads every destination under /d3/ride, so the platform stays Lfeen Ride', () => {
    const refs = ['TripRatingDispute', 'TripSupportCase', 'TripChatReport'];
    for (const referenceType of refs) {
      const dest = routeFor(notification({ type: 'RideSupportCaseOpened', referenceType, referenceId: 'x1' }));
      expect(dest?.commands[0]).toBe('ride');
    }
  });

  it('has no destination without a referenceId', () => {
    for (const referenceType of ['TripRatingDispute', 'TripSupportCase', 'TripChatReport']) {
      expect(routeFor(notification({ type: 'RideSupportCaseOpened', referenceType }))).toBeNull();
    }
  });
});

describe('relativeTime — Riyadh calendar days (BUG-2656)', () => {
  const at = (iso: string) => new Date(iso).getTime();

  it('reads two calendar days back as "2 days ago", not "yesterday", after only 39 hours', () => {
    // 21 Nov 7:31 pm Riyadh → 23 Nov 10:41 am Riyadh
    const now = at('2026-11-23T07:41:00Z');
    expect(relativeTime('2026-11-21T16:31:14Z', 'en', now)).toBe('2 days ago');
    expect(relativeTime('2026-11-21T16:31:14Z', 'ar', now)).toBe(
      new Intl.RelativeTimeFormat(appLocale('ar'), { numeric: 'always' }).format(-2, 'day'),
    );
  });

  it('reads last night 11 pm as "yesterday" the next morning, not "10 hours ago"', () => {
    const now = at('2026-11-23T07:00:00Z'); // 10 am Riyadh
    expect(relativeTime('2026-11-22T20:00:00Z', 'en', now)).toBe('yesterday');
    expect(relativeTime('2026-11-22T20:00:00Z', 'ar', now)).toBe(
      new Intl.RelativeTimeFormat(appLocale('ar'), { numeric: 'auto' }).format(-1, 'day'),
    );
  });

  it('switches day at Riyadh midnight, not UTC midnight', () => {
    // 22 Nov 11:30 pm Riyadh vs 23 Nov 12:30 am Riyadh — same UTC date, different Riyadh dates
    expect(relativeTime('2026-11-22T20:30:00Z', 'en', at('2026-11-22T21:30:00Z'))).toBe('yesterday');
  });

  it('uses hours and minutes within the same day', () => {
    const now = at('2026-11-23T09:00:00Z');
    expect(relativeTime('2026-11-23T07:00:00Z', 'en', now)).toBe('2 hours ago');
    expect(relativeTime('2026-11-23T08:55:00Z', 'en', now)).toBe('5 minutes ago');
    expect(relativeTime('2026-11-23T08:59:30Z', 'en', now)).toBe('this minute');
  });

  it('never says "tomorrow" or "in …" for a timestamp slightly ahead of the clock', () => {
    expect(relativeTime('2026-11-23T09:01:00Z', 'en', at('2026-11-23T09:00:00Z'))).toBe('this minute');
  });

  it('counts weeks, months and years from calendar days', () => {
    const now = at('2026-11-23T09:00:00Z');
    expect(relativeTime('2026-11-16T09:00:00Z', 'en', now)).toBe('1 week ago');
    expect(relativeTime('2026-10-01T09:00:00Z', 'en', now)).toBe('1 month ago');
    expect(relativeTime('2025-11-01T09:00:00Z', 'en', now)).toBe('1 year ago');
  });
});
