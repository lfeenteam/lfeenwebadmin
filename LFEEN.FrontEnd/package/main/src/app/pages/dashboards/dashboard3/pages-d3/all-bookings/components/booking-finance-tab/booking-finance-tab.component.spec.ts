import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconLoader2 } from 'angular-tabler-icons/icons';
import { BookingFinanceTabComponent } from './booking-finance-tab.component';
import { BookingService } from '../../services/booking.service';
import { BookingFinancialSummary, BookingStatus } from '../../interfaces/booking.model';

/** The financeTab keys the tab uses, as in src/assets/i18n/ar.json. */
const AR = {
  d3: { bookings: { detail: { financeTab: {
    rentSummaryTitle: 'ملخص الإيجار',
    nightlyRate: 'سعر الليلة',
    totalRent: 'إجمالي الإيجار',
    totalAmount: 'المبلغ الإجمالي',
    nightsBreakdown: {
      one: 'ليلة واحدة × {{rate}} ريال',
      two: 'ليلتان × {{rate}} ريال',
      few: '{{count}} ليالٍ × {{rate}} ريال',
      other: '{{count}} ليلة × {{rate}} ريال',
    },
    baseRent: 'الإيجار الأساسي',
    additionalFees: 'الرسوم الإضافية',
    breakdown: {
      rent: 'إيجار {{amount}}',
      discount: 'خصم {{amount}}',
      cancellation: '{{amount}} أُسقطت بالإلغاء',
      noShow: '{{amount}} أُسقطت لعدم الحضور',
      fees: 'رسوم {{amount}}',
    },
    reduction: {
      discount: 'الخصم',
      cancellation: 'المُسقَط بسبب الإلغاء',
      noShow: 'المُسقَط لعدم حضور الضيف',
    },
    waivedNote: {
      cancellation: 'أُلغي الحجز، فلا يوجد مبلغ مستحق',
      noShow: 'لم يحضر الضيف، فلا يوجد مبلغ مستحق',
    },
  } } } },
};

function summary(partial: Partial<BookingFinancialSummary>): BookingFinancialSummary {
  return {
    bookingId: 'b1', bookingNumber: '1', currencyCode: 'SAR',
    pricePerNight: 500, nights: 1,
    totalRentAmount: 500, paidRentAmount: 0, remainingRentAmount: 0,
    unitHasDeposit: false, requiredDepositAmount: 0, paidDepositAmount: 0, remainingDepositAmount: 0,
    ...partial,
  };
}

describe('BookingFinanceTabComponent (BUG-2646)', () => {
  let fixture: ComponentFixture<BookingFinanceTabComponent>;
  let response: BookingFinancialSummary;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BookingFinanceTabComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLoader2, IconAlertCircle })],
      providers: [{ provide: BookingService, useValue: { getBookingFinancialSummary: () => of(response) } }],
    })
      .overrideComponent(BookingFinanceTabComponent, { set: { styleUrl: undefined, styles: [] } })
      .compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', AR);
    translate.use('ar');
  });

  function render(data: Partial<BookingFinancialSummary>, status: BookingStatus | null = 'awaiting_checkin'): HTMLElement {
    response = summary(data);
    fixture = TestBed.createComponent(BookingFinanceTabComponent);
    const c = fixture.componentInstance;
    c.bookingId = data.bookingId ?? 'b1';
    c.bookingStatus = status;
    c.ngOnChanges({ bookingId: new SimpleChange(null, c.bookingId, true) });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  it('plain booking: «إجمالي الإيجار» with «ليلة واحدة × 500 ريال» and no reduction row', () => {
    const el = render({ baseRentAmount: 500, additionalFeesAmount: 0, discountAmount: 0, totalRentAmount: 500 });
    expect(text(el, '.fn-hero-label')).toBe('إجمالي الإيجار');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toContain('ليلة واحدة');
    expect(el.querySelector('[data-testid=finance-reduction-row]')).toBeNull();
  });

  it('discounted booking (735e7f33): 500 − 25 = 475 with a «الخصم» row', () => {
    const el = render({ baseRentAmount: 500, additionalFeesAmount: 0, discountAmount: 25, totalRentAmount: 475, remainingRentAmount: 475 });
    expect(text(el, '.fn-hero-label')).toBe('المبلغ الإجمالي');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 500 − خصم 25');
    const row = text(el, '[data-testid=finance-reduction-row]');
    expect(row).toContain('الخصم');
    expect(row).toContain('−25');
    expect(text(el, '.fn-list')).toContain('الإيجار الأساسي');
  });

  it('older API without discountAmount: works the discount out from the totals', () => {
    const el = render({ baseRentAmount: 1000, additionalFeesAmount: 0, totalRentAmount: 950 }, 'expired');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000 − خصم 50');
  });

  it('cancelled booking with total 0 (029dacd0): says it was cancelled, not a discount', () => {
    const el = render({ baseRentAmount: 500, additionalFeesAmount: 0, discountAmount: 500, totalRentAmount: 0 }, 'cancelled');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('أُلغي الحجز، فلا يوجد مبلغ مستحق');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('المُسقَط بسبب الإلغاء');
    expect(text(el, '[data-testid=finance-reduction-row]')).not.toContain('الخصم');
  });

  it('no-show booking with total 0 (ce3ffd8a): explains the no-show', () => {
    const el = render({ pricePerNight: 600, baseRentAmount: 600, additionalFeesAmount: 0, discountAmount: 600, totalRentAmount: 0 }, 'no_show');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('لم يحضر الضيف، فلا يوجد مبلغ مستحق');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('المُسقَط لعدم حضور الضيف');
  });

  it('cancelled booking with a partial charge: shows the amount waived by the cancellation', () => {
    const el = render({ nights: 2, baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 600, totalRentAmount: 400 }, 'cancelled');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000 − 600 أُسقطت بالإلغاء');
    expect(text(el, '.fn-list')).toContain('ليلتان × 500 ريال');
  });

  it('fees after booking still show rent + fees', () => {
    const el = render({ baseRentAmount: 500, additionalFeesAmount: 100, discountAmount: 0, totalRentAmount: 600 });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 500 + رسوم 100');
    expect(el.querySelector('[data-testid=finance-reduction-row]')).toBeNull();
    expect(text(el, '.fn-list')).toContain('الرسوم الإضافية');
  });
});
