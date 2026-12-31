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
    const statuses: Record<string, BookingStatus> = {
      OnHold: 'on_hold', Confirmed: 'confirmed', AwaitingPreviousGuestCheckOut: 'awaiting_previous_checkout',
      AwaitingPayment: 'awaiting_payment',
    };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        {
          provide: BookingService,
          useValue: {
            getBookingDetail: () => of(null),
            mapStatus: (s: string) => statuses[s] ?? 'unknown',
            // The real one: it only calls mapStatus above.
            resolveStatus: BookingService.prototype.resolveStatus,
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

  // BUG-4585: the unit is still occupied by an earlier guest.
  it('AwaitingPreviousGuestCheckOut: own status and label, no hold box', () => {
    TestBed.inject(TranslateService).setTranslation('en', {
      d3: { bookings: { status: { awaitingPreviousCheckout: 'Awaiting Previous Guest Check-out' } } },
    });
    const v = map({ displayStatusKey: 'AwaitingPreviousGuestCheckOut', holdExpiresAtUtc: '2026-12-16T10:10:00Z' });
    expect(v.status).toBe('awaiting_previous_checkout');
    expect(v.hold).toBeNull();
    expect(component.statusLabel(v.status)).toBe('Awaiting Previous Guest Check-out');
  });

  // BUG-5321: real reply, booking 261231125308824.
  it('AwaitingPayment: own badge and label, and the hold box of an OnHold booking', () => {
    TestBed.inject(TranslateService).setTranslation('en', {
      d3: { bookings: { status: { awaitingPayment: 'Awaiting Payment' } } },
    });
    const v = map({ displayStatusKey: 'AwaitingPayment', displayStatusLabel: 'بانتظار الدفع', holdExpiresAtUtc: '2026-12-31T16:30:00Z' });
    expect(v.status).toBe('awaiting_payment');
    expect(v.serverStatusLabel).toBeNull();
    expect(component.statusText(v)).toBe('Awaiting Payment');
    expect(v.hold?.expiresAt).not.toBeNull();
  });

  it('a status key this build does not know: the server label, behaves as its displayStatus', () => {
    const v = map({ displayStatusKey: 'AwaitingSomethingNew', displayStatusLabel: 'بانتظار شيء جديد', holdExpiresAtUtc: '2026-12-31T16:30:00Z' });
    expect(v.status).toBe('on_hold');
    expect(component.statusText(v)).toBe('بانتظار شيء جديد');
    expect(v.hold).not.toBeNull();
  });

  it('a known key keeps our own label even when the server sends one', () => {
    expect(map({ displayStatusKey: 'Confirmed', displayStatusLabel: 'x' }).serverStatusLabel).toBeNull();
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

  // TAS-3641: the expected arrival and the occasion the guest picked at checkout.
  describe('guest choices (expected arrival, stay occasion)', () => {
    it('older API (fields missing) or null: both empty, the rows show "—"', () => {
      for (const v of [map({}), map({ expectedArrival: null, stayOccasion: null })]) {
        expect(v.guestChoices.expectedArrival).toBeNull();
        expect(v.guestChoices.occasion).toBeNull();
      }
    });

    // Real reply, booking 261210044925347.
    it('expected arrival: the label, not after midnight', () => {
      const v = map({ expectedArrival: { date: '2027-01-27', time: '15:30', isAfterMidnight: false, label: '15:30' } });
      expect(v.guestChoices.expectedArrival).toEqual({ label: '15:30', afterMidnight: false });
    });

    it('expected arrival after midnight: flagged; no label falls back to the time', () => {
      const v = map({ expectedArrival: { date: '2027-01-28', time: '01:00', isAfterMidnight: true, label: '' } });
      expect(v.guestChoices.expectedArrival).toEqual({ label: '01:00', afterMidnight: true });
    });

    it('expected arrival with no text at all: treated as not picked', () => {
      expect(map({ expectedArrival: { date: '2027-01-27', time: ' ', label: null } }).guestChoices.expectedArrival).toBeNull();
    });

    // Real reply, booking 261206131001114.
    it('occasion: the label in the current language, the icon by key', () => {
      const occasion = map({ stayOccasion: { key: 'Anniversary', label: 'ذكرى زواج', labelAr: 'ذكرى زواج', labelEn: 'Wedding anniversary' } }).guestChoices.occasion!;
      expect(component.occasionText(occasion)).toBe('Wedding anniversary');
      expect(component.occasionIcon(occasion)).toBe('heart');
      TestBed.inject(TranslateService).use('ar');
      expect(component.occasionText(occasion)).toBe('ذكرى زواج');
    });

    it('occasion "Other" with only the Arabic text: shown in English too, generic icon', () => {
      const occasion = map({ stayOccasion: { key: 'Other', labelAr: 'مناسبة خاصة', labelEn: null } }).guestChoices.occasion!;
      expect(component.occasionText(occasion)).toBe('مناسبة خاصة');
      expect(component.occasionIcon(occasion)).toBe('sparkles');
    });

    it('occasion with no labels: the raw key; with nothing at all: empty', () => {
      const occasion = map({ stayOccasion: { key: 'Birthday' } }).guestChoices.occasion!;
      expect(component.occasionText(occasion)).toBe('Birthday');
      expect(component.occasionIcon(occasion)).toBe('gift');
      expect(map({ stayOccasion: { key: '', label: ' ' } }).guestChoices.occasion).toBeNull();
    });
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
