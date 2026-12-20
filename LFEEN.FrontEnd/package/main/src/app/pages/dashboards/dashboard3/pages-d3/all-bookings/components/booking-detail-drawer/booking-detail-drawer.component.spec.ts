import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { BookingDetailApiItem, BookingStatus } from '../../interfaces/booking.model';
import { CopyService } from '../../../../services/copy.service';
import { BookingDetailDrawerComponent } from './booking-detail-drawer.component';

describe('BookingDetailDrawerComponent — hold info and guest counts (BUG-4181)', () => {
  let component: BookingDetailDrawerComponent;

  const base: BookingDetailApiItem = {
    bookingId: '4a023e85-0cb9-4355-a5f6-ade274ac70eb',
    bookingNumber: '261206151335194',
    customerName: 'Guest', customerPhone: '+966500000000', companions: [],
    unitId: 20, unitNumber: '101', unitTypeName: 'Room',
    propertyId: 14, propertyName: 'Hotel', city: 'Jazan',
    checkIn: '2026-12-20T12:00:00Z', checkOut: '2026-12-22T09:00:00Z', nights: 2,
    checkedInAtUtc: null, checkedOutAtUtc: null,
    displayStatus: 'OnHold', displayStatusKey: 'OnHold', displayStatusLabel: 'On hold',
    createdAtUtc: '2026-12-16T09:00:00Z',
  };
  const map = (p: Partial<BookingDetailApiItem>) => (component as any).mapDetail({ ...base, ...p });

  beforeEach(() => {
    const statuses: Record<string, BookingStatus> = { OnHold: 'on_hold', Confirmed: 'confirmed' };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        {
          provide: BookingService,
          useValue: {
            getBookingDetail: () => of(null),
            mapStatus: (s: string) => statuses[s] ?? 'unknown',
            getInitials: () => 'G',
            colorIndexForId: () => 0,
          },
        },
        { provide: CopyService, useValue: { copy: () => true } },
      ],
    });
    TestBed.inject(TranslateService).use('en');
    component = TestBed.runInInjectionContext(() => new BookingDetailDrawerComponent());
  });

  it('older API (no new fields): no hold box, no guest-count rows', () => {
    const v = map({});
    expect(v.hold).toBeNull();
    expect(v.guest.showCounts).toBeFalse();
  });

  // Real reply, booking 261207125444346 (entered without a client): the counts are sent as null.
  it('counts sent as null: rows shown as "—", not hidden', () => {
    const v = map({ adultCount: null, childrenCount: null, holdExpiresAtUtc: null, holdKeptByPayment: false, holdKeptReason: null });
    expect(v.guest.showCounts).toBeTrue();
    expect(v.guest.adults).toBeNull();
    expect(v.guest.children).toBeNull();
    expect(v.hold).toBeNull();
  });

  it('OnHold with an expiry: shows when it ends', () => {
    const v = map({ holdExpiresAtUtc: '2026-12-16T10:10:00Z', holdKeptByPayment: false });
    expect(v.hold?.keptByPayment).toBeFalse();
    expect(v.hold?.expiresAt).not.toBeNull();
  });

  it('OnHold kept by a payment: flags it and keeps the server reason', () => {
    const v = map({ holdExpiresAtUtc: '2026-12-16T10:10:00Z', holdKeptByPayment: true, holdKeptReason: ' Payment 123 pending ' });
    expect(v.hold?.keptByPayment).toBeTrue();
    expect(v.hold?.reason).toBe('Payment 123 pending');
  });

  it('kept by a payment without a reason: still shown (template uses the fallback text)', () => {
    const v = map({ holdKeptByPayment: true, holdKeptReason: null, holdExpiresAtUtc: null });
    expect(v.hold?.keptByPayment).toBeTrue();
    expect(v.hold?.reason).toBeNull();
  });

  it('not OnHold: no hold box even if the fields are sent', () => {
    expect(map({ displayStatusKey: 'Confirmed', holdExpiresAtUtc: '2026-12-16T10:10:00Z', holdKeptByPayment: true }).hold).toBeNull();
  });

  it('OnHold with neither field: no empty box', () => {
    expect(map({ holdExpiresAtUtc: null, holdKeptByPayment: false }).hold).toBeNull();
  });

  it('guest counts, 0 children included', () => {
    const v = map({ adultCount: 1, childrenCount: 0 });
    expect(v.guest.showCounts).toBeTrue();
    expect(v.guest.adults).toBe(1);
    expect(v.guest.children).toBe(0);
  });

  // BUG-4547: on phones the summary scrolls away under the stuck tabs.
  describe('switching tabs on a phone (summary scrolls with the content)', () => {
    const SUMMARY_HEIGHT = 330;
    let scroller: { scrollTop: number };

    beforeEach(() => {
      scroller = { scrollTop: 0 };
      (component as any).bdScroll = { nativeElement: scroller };
      (component as any).bdSummary = { nativeElement: { offsetHeight: SUMMARY_HEIGHT } };
    });

    it('scrolled deep into a tab: the next tab opens from its top, tabs still in view', () => {
      scroller.scrollTop = 900;
      component.setDetailTab('finance');
      expect(component.activeDetailTab).toBe('finance');
      expect(scroller.scrollTop).toBe(SUMMARY_HEIGHT);
    });

    it('summary still (partly) visible: the scroll is left where it is', () => {
      scroller.scrollTop = 120;
      component.setDetailTab('log');
      expect(scroller.scrollTop).toBe(120);
    });

    it('tapping the tab that is already open does not move the page', () => {
      scroller.scrollTop = 900;
      component.setDetailTab('details');
      expect(scroller.scrollTop).toBe(900);
    });

    it('wide screen (the wrapper never scrolls) or not rendered yet: nothing breaks', () => {
      component.setDetailTab('services');
      expect(scroller.scrollTop).toBe(0);
      (component as any).bdScroll = undefined;
      expect(() => component.setDetailTab('finance')).not.toThrow();
      expect(component.visitedTabs.finance).toBeTrue();
    });
  });
});
