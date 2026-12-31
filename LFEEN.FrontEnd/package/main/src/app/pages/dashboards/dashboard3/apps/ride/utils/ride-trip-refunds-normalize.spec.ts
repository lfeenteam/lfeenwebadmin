import { HttpErrorResponse } from '@angular/common/http';
import { routeFor } from '../../../pages-d3/notifications/notification-presentation';
import { toFinanceDashboard } from './ride-finance-normalize';
import { parseRideTripRefundError } from './ride-trip-refunds-errors';
import { refundNotSent, riyalsToHalalas, toRefundDetail, toRefundPage } from './ride-trip-refunds-normalize';

const ITEM = {
  refundId: 'r-1', number: 'RF-9FC794B6', tripId: 't-1', riderUserId: 'u-1', riderName: 'خالد', driverUserId: 'd-1', driverName: 'فهد',
  statusKey: 'requested', reasonKey: 'longer_route', reasonText: 'طريق أطول', note: null,
  requestedHalalas: 600, approvedHalalas: null, captainHalalas: null, methodKey: null, points: null, failureCode: null,
  requestedAtUtc: '2026-12-30T08:00:00Z', takenBy: null, takenAtUtc: null, decidedBy: null, decidedAtUtc: null,
  confirmedBy: null, rejectionKey: null, completedAtUtc: null, captainDeductionHalalas: null,
};

describe('TAS-4090 trip refunds: reading the relay', () => {
  it('reads the list with its counts (the guide\'s shape)', () => {
    const page = toRefundPage({
      items: [ITEM], totalCount: 1, pageNumber: 1, pageSize: 20, totalPages: 1,
      counts: { requested: 3, inReview: 1, awaitingApproval: 2, failed: 0, oldestRequestedAtUtc: '2026-12-29T08:00:00Z' },
    }, { pageNumber: 1, pageSize: 20 });
    expect(page.items.length).toBe(1);
    expect(page.items[0]).toEqual(jasmine.objectContaining({ refundId: 'r-1', number: 'RF-9FC794B6', statusKey: 'requested', requestedHalalas: 600 }));
    expect(page.counts).toEqual({ requested: 3, inReview: 1, awaitingApproval: 2, failed: 0, oldestRequestedAtUtc: '2026-12-29T08:00:00Z' });
  });

  it('accepts a { data } wrapper and never breaks on missing fields', () => {
    const page = toRefundPage({ data: { items: [{ id: 'x' }, { nothing: true }] } }, { pageNumber: 2, pageSize: 20 });
    expect(page.items.length).toBe(1);
    expect(page.items[0].refundId).toBe('x');
    expect(page.items[0].statusKey).toBe('requested');
    expect(page.counts.requested).toBe(0);
    expect(page.pageNumber).toBe(2);
  });

  it('reads the details: the refund, the amounts, the flags, and the guide\'s reasons when none are sent', () => {
    const d = toRefundDetail({
      refund: { ...ITEM, statusKey: 'in_review', takenBy: 'سارة' }, decisionNote: null,
      paidHalalas: 1850, refundableHalalas: 600, wouldReturnBy: 'points', supportLimitHalalas: 5000, captainMaxHalalas: 600,
      canTake: false, canDecide: true, canConfirm: false, canReject: true, canSendAsPoints: false,
    }, 'r-1');
    expect(d.refund.takenBy).toBe('سارة');
    expect(d.paidHalalas).toBe(1850);
    expect(d.refundableHalalas).toBe(600);
    expect(d.wouldReturnBy).toBe('points');
    expect(d.supportLimitHalalas).toBe(5000);
    expect([d.canTake, d.canDecide, d.canConfirm, d.canReject, d.canSendAsPoints]).toEqual([false, true, false, true, false]);
    expect(d.rejections.map((r) => r.key)).toEqual(['amount_correct', 'not_enough_information', 'already_settled', 'other']);
    expect(d.trip).toBeNull();
  });

  it('keeps the relay\'s own rejection labels', () => {
    const d = toRefundDetail({ refund: ITEM, rejections: [{ key: 'amount_correct', label: 'المبلغ صحيح' }] }, 'r-1');
    expect(d.rejections).toEqual([{ key: 'amount_correct', label: 'المبلغ صحيح' }]);
  });

  it('"not sent" is statusKey failed, or approved with a failureCode', () => {
    expect(refundNotSent({ statusKey: 'failed', failureCode: null })).toBeTrue();
    expect(refundNotSent({ statusKey: 'approved', failureCode: 'card_declined' })).toBeTrue();
    expect(refundNotSent({ statusKey: 'approved', failureCode: null })).toBeFalse();
    expect(refundNotSent({ statusKey: 'refunded', failureCode: null })).toBeFalse();
  });

  it('reads typed riyals as halalas (Arabic digits and a decimal comma too)', () => {
    expect(riyalsToHalalas('6')).toBe(600);
    expect(riyalsToHalalas('12.5')).toBe(1250);
    expect(riyalsToHalalas('12,5')).toBe(1250);
    expect(riyalsToHalalas('١٢٫٥')).toBe(1250);
    expect(riyalsToHalalas('1,250.50')).toBe(125050);
    expect(riyalsToHalalas('')).toBeNull();
    expect(riyalsToHalalas('abc')).toBeNull();
    expect(riyalsToHalalas('-3')).toBeNull();
  });
});

describe('TAS-4090 trip refunds: errors', () => {
  const err = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

  it('maps every code of the guide to where it shows', () => {
    const t = (code: string, status = 409) => parseRideTripRefundError(err(status, { errorCode: code, message: 'm' })).target;
    expect(t('TRIP_REFUND_DECIDED')).toBe('decided');
    expect(t('TRIP_REFUND_NEEDS_ANOTHER_AGENT')).toBe('anotherAgent');
    expect(t('CONFLICT')).toBe('conflict');
    expect(t('TRIP_REFUND_AMOUNT_TOO_HIGH', 400)).toBe('amount');
    expect(t('TRIP_REFUND_NOTE_REQUIRED', 400)).toBe('note');
    expect(t('TRIP_REFUND_REJECTION_INVALID', 400)).toBe('rejection');
    expect(t('TRIP_REFUND_FILTER_INVALID', 400)).toBe('filter');
    expect(t('TRIP_REFUND_NOT_FOUND', 404)).toBe('notFound');
  });

  it('reads the highest allowed amount (data.maxHalalas) and the API\'s words', () => {
    const e = parseRideTripRefundError(err(400, { errorCode: 'TRIP_REFUND_AMOUNT_TOO_HIGH', message: 'كبير', data: { maxHalalas: 600 } }));
    expect(e.maxHalalas).toBe(600);
    expect(e.apiMessage).toBe('كبير');
  });

  it('403 = no permission, an unknown 409 = changed meanwhile, no answer = network', () => {
    expect(parseRideTripRefundError(err(403, null)).target).toBe('forbidden');
    expect(parseRideTripRefundError(err(409, {})).target).toBe('conflict');
    expect(parseRideTripRefundError(err(0, null)).messageKey).toContain('network');
  });
});

describe('TAS-4090 finance dashboard: refunds', () => {
  it('reads the refunds object when the relay sends it', () => {
    const d = toFinanceDashboard({ refunds: { cardRefundedHalalas: 12000, pointsRefundedHalalas: 3000, captainBorneHalalas: 1500 } });
    expect(d.refunds).toEqual({ cardRefundedHalalas: 12000, pointsRefundedHalalas: 3000, captainBorneHalalas: 1500 });
  });

  it('leaves it out for an older relay, so the answer keeps its old shape', () => {
    expect('refunds' in toFinanceDashboard({ money: {} })).toBeFalse();
  });
});

describe('TAS-4090 notifications: a refund opens its page', () => {
  it('TripRefund → /ride/support/refunds/:id', () => {
    const dest = routeFor({ referenceId: 'r-1', referenceType: 'TripRefund' } as any);
    expect(dest).toEqual({ commands: ['ride', 'support', 'refunds', 'r-1'] });
  });
});
