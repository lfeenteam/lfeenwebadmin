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
