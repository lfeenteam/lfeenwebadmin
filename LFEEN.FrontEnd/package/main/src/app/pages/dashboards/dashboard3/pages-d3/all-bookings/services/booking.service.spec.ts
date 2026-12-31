import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BookingService } from './booking.service';
import { BookingApiItem } from '../interfaces/booking.model';

// BUG-4585: Admin API now derives AwaitingPreviousGuestCheckOut (as the host does) for a
// booking whose unit still holds a guest who hasn't checked out.
describe('BookingService — AwaitingPreviousGuestCheckOut (BUG-4585)', () => {
  let service: BookingService;

  const item = (p: Partial<BookingApiItem>): BookingApiItem => ({
    bookingId: '1b2c3d4e-0000-0000-0000-000000000001',
    bookingNumber: '261108055529197',
    customerName: 'Guest', customerPhone: '+966555555555',
    unitId: 244, unitName: 'Room',
    checkIn: '2026-12-20T12:00:00Z', checkOut: '2026-12-21T09:00:00Z',
    amount: 100,
    displayStatusKey: 'Confirmed',
    isClientPortalBooking: true,
    ...p,
  } as BookingApiItem);

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [{ provide: HttpClient, useValue: {} }],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', {
      d3: { bookings: { status: { awaitingPreviousCheckout: 'بانتظار خروج النزيل السابق', confirmed: 'مؤكد' } } },
    });
    translate.use('ar');
    service = TestBed.inject(BookingService);
  });

  it('maps the new key to its own status instead of "unknown"', () => {
    expect(service.mapStatus('AwaitingPreviousGuestCheckOut')).toBe('awaiting_previous_checkout');
    expect(service.mapStatus('awaiting_previous_checkout')).toBe('awaiting_previous_checkout');
  });

  it('row shows the host wording and keeps the move/cancel actions of a confirmed booking', () => {
    const b = service.mapApiItemToBooking(item({ displayStatusKey: 'AwaitingPreviousGuestCheckOut' }), 'ar');
    expect(b.status).toBe('awaiting_previous_checkout');
    expect(b.statusLabel).toBe('بانتظار خروج النزيل السابق');
    expect(b.canModify).toBeTrue();
    expect(b.isOverdueArrival).toBeFalse();
  });

  it('existing statuses are unchanged', () => {
    expect(service.mapStatus('Confirmed')).toBe('confirmed');
    expect(service.mapStatus('AwaitingCheckOut')).toBe('awaiting_checkout');
    expect(service.mapStatus('Unconfirmed')).toBe('unconfirmed');
    expect(service.mapStatus('SomethingNew')).toBe('unknown');
    expect(service.mapApiItemToBooking(item({}), 'ar').canModify).toBeTrue();
    expect(service.mapApiItemToBooking(item({ displayStatusKey: 'AwaitingCheckOut' }), 'ar').canModify).toBeFalse();
  });
});

// BUG-5321: AwaitingPayment (an OnHold booking waiting for payment) read "Unknown".
describe('BookingService — AwaitingPayment and status keys this build does not know (BUG-5321)', () => {
  let service: BookingService;

  // Real reply, booking 261231125308824.
  const item = (p: Partial<BookingApiItem>): BookingApiItem => ({
    bookingId: '1b2c3d4e-0000-0000-0000-000000000002',
    bookingNumber: '261231125308824',
    customerName: 'Guest', customerPhone: '+966559364101',
    unitId: 244, unitName: 'Studio',
    checkIn: '2027-03-08T12:00:00Z', checkOut: '2027-03-09T09:00:00Z',
    amount: 345,
    displayStatus: 'OnHold', displayStatusKey: 'AwaitingPayment', displayStatusLabel: 'بانتظار الدفع',
    isClientPortalBooking: true,
    ...p,
  } as BookingApiItem);

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [{ provide: HttpClient, useValue: {} }],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {
      d3: { bookings: { status: {
        awaitingPayment: 'Awaiting Payment', onHold: 'On Hold', confirmed: 'Confirmed', unknown: 'Unknown',
      } } },
    });
    translate.use('en');
    service = TestBed.inject(BookingService);
  });

  it('AwaitingPayment: own status, our translated label (not the Arabic server label), OnHold actions', () => {
    expect(service.mapStatus('AwaitingPayment')).toBe('awaiting_payment');
    const b = service.mapApiItemToBooking(item({}), 'en');
    expect(b.status).toBe('awaiting_payment');
    expect(b.statusLabel).toBe('Awaiting Payment');
    expect(b.canModify).toBeTrue();
  });

  it('a key this build does not know: the server label, and it behaves as its displayStatus', () => {
    const b = service.mapApiItemToBooking(item({ displayStatusKey: 'AwaitingSomethingNew' as any, displayStatusLabel: ' بانتظار شيء جديد ' }), 'en');
    expect(b.status).toBe('on_hold');
    expect(b.statusLabel).toBe('بانتظار شيء جديد');
    expect(b.canModify).toBeTrue();
  });

  it('unknown key without a server label: falls back to the displayStatus wording', () => {
    const b = service.mapApiItemToBooking(item({ displayStatusKey: 'AwaitingSomethingNew' as any, displayStatusLabel: '' }), 'en');
    expect(b.statusLabel).toBe('On Hold');
  });

  it('unknown key and unknown displayStatus: server label, status stays unknown', () => {
    const b = service.mapApiItemToBooking(item({ displayStatusKey: 'X' as any, displayStatus: 'Y' }), 'en');
    expect(b.status).toBe('unknown');
    expect(b.statusLabel).toBe('بانتظار الدفع');
    expect(b.canModify).toBeFalse();
  });

  it('known keys and Unknown itself are never overridden by displayStatus or the server label', () => {
    const confirmed = service.mapApiItemToBooking(item({ displayStatusKey: 'Confirmed', displayStatus: 'OnHold', displayStatusLabel: 'x' }), 'en');
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.statusLabel).toBe('Confirmed');
    const unknown = service.mapApiItemToBooking(item({ displayStatusKey: 'Unknown', displayStatus: 'OnHold', displayStatusLabel: 'x' }), 'en');
    expect(unknown.status).toBe('unknown');
    expect(unknown.statusLabel).toBe('Unknown');
    expect(service.resolveStatus(null, 'OnHold')).toBe('unknown');
  });
});
