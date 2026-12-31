import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconInfoCircle, IconLoader2 } from 'angular-tabler-icons/icons';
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
    otherAdjustments: 'تعديلات أخرى',
    breakdown: {
      rent: 'إيجار {{amount}}',
      discount: 'خصم {{amount}}',
      cancellation: '{{amount}} أُسقطت بالإلغاء',
      noShow: '{{amount}} أُسقطت لعدم الحضور',
      expiry: '{{amount}} أُسقطت لانتهاء صلاحية الحجز',
      earlyCheckout: '{{amount}} أُسقطت بسبب الخروج المبكر',
      fees: 'رسوم {{amount}}',
      otherAdjustments: 'تعديلات أخرى {{amount}}',
    },
    reduction: {
      discount: 'الخصم',
      cancellation: 'المُسقَط بسبب الإلغاء',
      noShow: 'المُسقَط لعدم حضور الضيف',
      expiry: 'المُسقَط بسبب انتهاء الصلاحية',
      earlyCheckout: 'المُسقَط بسبب الخروج المبكر',
    },
    waivedNote: {
      cancellation: 'أُلغي الحجز، فلا يوجد مبلغ مستحق',
      noShow: 'لم يحضر الضيف، فلا يوجد مبلغ مستحق',
      expiry: 'انتهت صلاحية الحجز، فلا يوجد مبلغ مستحق',
    },
    refundDue: 'مستحق للضيف (استرداد)',
    noDeposit: 'لا يوجد مبلغ تأمين لهذه الوحدة',
    depositClosedNote: {
      cancelled: 'أُلغي الحجز، فلا يُطلب تأمين',
      expired: 'انتهت صلاحية الحجز، فلا يُطلب تأمين',
      noShow: 'لم يحضر الضيف، فلا يُطلب تأمين',
      closed: 'أُغلق الحجز، فلا يُطلب تأمين',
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
      imports: [BookingFinanceTabComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLoader2, IconAlertCircle, IconInfoCircle })],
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
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 500.00 − خصم 25.00');
    const row = text(el, '[data-testid=finance-reduction-row]');
    expect(row).toContain('الخصم');
    expect(row).toContain('−25');
    expect(text(el, '.fn-list')).toContain('الإيجار الأساسي');
  });

  it('older API without discountAmount: works the discount out from the totals', () => {
    const el = render({ baseRentAmount: 1000, additionalFeesAmount: 0, totalRentAmount: 950 }, 'expired');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 50.00');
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

  it('BUG-4444: expired booking with total 0 (261213134914768): says it expired, not a discount', () => {
    const el = render({ pricePerNight: 730, baseRentAmount: 730, additionalFeesAmount: 0, discountAmount: 730, totalRentAmount: 0, discountReason: null }, 'expired');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('انتهت صلاحية الحجز، فلا يوجد مبلغ مستحق');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).not.toContain('خصم');
    const row = text(el, '[data-testid=finance-reduction-row]');
    expect(row).toContain('المُسقَط بسبب انتهاء الصلاحية');
    expect(row).toContain('−730');
    expect(row).not.toContain('الخصم');
    expect(el.querySelector('[data-testid=finance-early-checkout-row]')).toBeNull();
  });

  it('BUG-4444: expired booking with a real coupon and a total above 0 keeps the discount', () => {
    const el = render({ baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 50, totalRentAmount: 950 }, 'expired');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 50.00');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('الخصم');
  });

  it('BUG-4470: cancelled booking with a total above 0: the reduction is a discount, not waived', () => {
    const el = render({ nights: 2, baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 600, totalRentAmount: 400 }, 'cancelled');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 600.00');
    expect(text(el, '.fn-list')).toContain('ليلتان × 500.00 ريال');
  });

  it('BUG-4470: no-show 261206102734571 (500 − 25 = 475, paid 475): «خصم 25», not «أُسقطت لعدم الحضور»', () => {
    const el = render({ baseRentAmount: 500, additionalFeesAmount: 0, discountAmount: 25, discountReason: null,
      totalRentAmount: 475, paidRentAmount: 475, remainingRentAmount: 0 }, 'no_show');
    expect(text(el, '.fn-hero-amount')).toContain('475');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 500.00 − خصم 25.00');
    const row = text(el, '[data-testid=finance-reduction-row]');
    expect(row).toContain('الخصم');
    expect(row).toContain('−25');
    expect(row).not.toContain('المُسقَط');
    expect(el.textContent).not.toContain('لعدم الحضور');
    expect(el.textContent).not.toContain('فلا يوجد مبلغ مستحق');
  });

  it('BUG-4470: cancelled 261210074726997 (140 − 14 = 126, unpaid): «خصم 14» and remaining 0', () => {
    const el = render({ baseRentAmount: 140, additionalFeesAmount: 0, discountAmount: 14, discountReason: null,
      totalRentAmount: 126, paidRentAmount: 0, remainingRentAmount: 126 }, 'cancelled');
    expect(text(el, '.fn-hero-amount')).toContain('126');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 140.00 − خصم 14.00');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('الخصم');
    expect(el.textContent).not.toContain('بالإلغاء');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
  });

  it('BUG-4470: no-show 261126135226013 (1000 − 990 = 10): still a discount while the total is above 0', () => {
    const el = render({ baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 990, totalRentAmount: 10 }, 'no_show');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 990.00');
  });

  it('BUG-4470: expired booking with an unpaid remainder: remaining 0', () => {
    const el = render({ baseRentAmount: 500, discountAmount: 0, totalRentAmount: 500, remainingRentAmount: 500 }, 'expired');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
  });

  it('BUG-4470: no-show remainder is shown as the API sends it (not forced to 0)', () => {
    const el = render({ totalRentAmount: 500, paidRentAmount: 200, remainingRentAmount: 300 }, 'no_show');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('300.00');
  });

  it('BUG-4470: live booking keeps its remainder (regression)', () => {
    const el = render({ totalRentAmount: 500, paidRentAmount: 100, remainingRentAmount: 400 }, 'awaiting_checkin');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('400.00');
  });

  it('fees after booking still show rent + fees', () => {
    const el = render({ baseRentAmount: 500, additionalFeesAmount: 100, discountAmount: 0, totalRentAmount: 600 });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 500.00 + رسوم 100.00');
    expect(el.querySelector('[data-testid=finance-reduction-row]')).toBeNull();
    expect(text(el, '.fn-list')).toContain('الرسوم الإضافية');
  });
});

describe('BookingFinanceTabComponent (BUG-3921: overpaid rent, closed-booking deposit)', () => {
  let fixture: ComponentFixture<BookingFinanceTabComponent>;
  let response: BookingFinancialSummary;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BookingFinanceTabComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLoader2, IconAlertCircle, IconInfoCircle })],
      providers: [{ provide: BookingService, useValue: { getBookingFinancialSummary: () => of(response) } }],
    })
      .overrideComponent(BookingFinanceTabComponent, { set: { styleUrl: undefined, styles: [] } })
      .compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', AR);
    translate.use('ar');
  });

  function render(data: Partial<BookingFinancialSummary>, status: BookingStatus | null): HTMLElement {
    response = summary(data);
    fixture = TestBed.createComponent(BookingFinanceTabComponent);
    const c = fixture.componentInstance;
    c.bookingId = 'b1';
    c.bookingStatus = status;
    c.ngOnChanges({ bookingId: new SimpleChange(null, 'b1', true) });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const refundRow = (el: HTMLElement) => el.querySelector('[data-testid=finance-refund-due]');
  const closedNote = (el: HTMLElement) => el.querySelector('[data-testid=finance-deposit-closed-note]');

  /** 261209122638241: paid 950 cash, total 475 after the early checkout. */
  const overpaid = { baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 525, totalRentAmount: 475, paidRentAmount: 950 };

  it('overpaid, up-to-date API: remaining 0 and «مستحق للضيف (استرداد) 475»', () => {
    const el = render({ ...overpaid, remainingRentAmount: 0, refundDueAmount: 475 }, 'completed');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
    expect(text(el, '[data-testid=finance-refund-due]')).toContain('مستحق للضيف (استرداد)');
    expect(text(el, '[data-testid=finance-refund-due]')).toContain('475');
  });

  it('overpaid, older API (-475, refundDue 0): remaining shows 0, never «-475», and no refund row is invented', () => {
    const el = render({ ...overpaid, remainingRentAmount: -475, refundDueAmount: 0 }, 'completed');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
    expect(el.textContent).not.toContain('-475');
    expect(refundRow(el)).toBeNull();
  });

  it('overpaid, API without refundDueAmount at all: remaining 0, no refund row', () => {
    const el = render({ ...overpaid, remainingRentAmount: -475 }, 'completed');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
    expect(refundRow(el)).toBeNull();
  });

  it('refund closed without paying (ResolvedWithoutRefund → refundDue 0): no refund row', () => {
    const el = render({ ...overpaid, remainingRentAmount: 0, refundDueAmount: 0 }, 'completed');
    expect(refundRow(el)).toBeNull();
  });

  it('booking still owed (regression): remaining stays positive, no refund row', () => {
    const el = render({ totalRentAmount: 1000, paidRentAmount: 400, remainingRentAmount: 600, refundDueAmount: 0 }, 'checked_in');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('600.00');
    expect(refundRow(el)).toBeNull();
  });

  /** 261210141205427: cancelled, nothing paid, deposit 1000. */
  const unpaidDeposit = { unitHasDeposit: true, requiredDepositAmount: 1000, paidDepositAmount: 0 };

  it('cancelled, up-to-date API (depositCollectionClosed): deposit remaining 0 with the cancellation note', () => {
    const el = render({ ...unpaidDeposit, remainingDepositAmount: 0, depositCollectionClosed: true }, 'cancelled');
    expect(text(el, '[data-testid=finance-deposit-remaining]')).toContain('0');
    expect(text(el, '[data-testid=finance-deposit-remaining]')).not.toContain('1,000');
    expect(text(el, '[data-testid=finance-deposit-closed-note]')).toBe('أُلغي الحجز، فلا يُطلب تأمين');
  });

  it('cancelled, older API still sending 1000: deposit remaining 0 from the booking status', () => {
    const el = render({ ...unpaidDeposit, remainingDepositAmount: 1000 }, 'cancelled');
    expect(text(el, '[data-testid=finance-deposit-remaining]')).not.toContain('1,000');
    expect(closedNote(el)).not.toBeNull();
  });

  it('expired and no-show bookings: deposit remaining 0 with their own note', () => {
    let el = render({ ...unpaidDeposit, remainingDepositAmount: 1000 }, 'expired');
    expect(text(el, '[data-testid=finance-deposit-remaining]')).not.toContain('1,000');
    expect(text(el, '[data-testid=finance-deposit-closed-note]')).toBe('انتهت صلاحية الحجز، فلا يُطلب تأمين');

    el = render({ ...unpaidDeposit, remainingDepositAmount: 1000 }, 'no_show');
    expect(text(el, '[data-testid=finance-deposit-remaining]')).not.toContain('1,000');
    expect(text(el, '[data-testid=finance-deposit-closed-note]')).toBe('لم يحضر الضيف، فلا يُطلب تأمين');
  });

  it('API says closed but the status is unknown: generic note', () => {
    const el = render({ ...unpaidDeposit, remainingDepositAmount: 0, depositCollectionClosed: true }, null);
    expect(text(el, '[data-testid=finance-deposit-closed-note]')).toBe('أُغلق الحجز، فلا يُطلب تأمين');
  });

  it('live booking with an uncollected deposit (regression): still shows 1,000 and no note', () => {
    const el = render({ ...unpaidDeposit, remainingDepositAmount: 1000, depositCollectionClosed: false }, 'awaiting_checkin');
    expect(text(el, '[data-testid=finance-deposit-remaining]')).toContain('1,000');
    expect(closedNote(el)).toBeNull();
  });

  it('booking status turns cancelled after the summary loaded: deposit remaining drops to 0', () => {
    const el = render({ ...unpaidDeposit, remainingDepositAmount: 1000 }, 'awaiting_checkin');
    expect(text(el, '[data-testid=finance-deposit-remaining]')).toContain('1,000');
    fixture.componentInstance.bookingStatus = 'cancelled';
    fixture.detectChanges();
    expect(text(el, '[data-testid=finance-deposit-remaining]')).not.toContain('1,000');
    expect(closedNote(el)).not.toBeNull();
  });
});

describe('BookingFinanceTabComponent (BUG-3922: nights waived by an early checkout)', () => {
  let fixture: ComponentFixture<BookingFinanceTabComponent>;
  let response: BookingFinancialSummary;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BookingFinanceTabComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLoader2, IconAlertCircle, IconInfoCircle })],
      providers: [{ provide: BookingService, useValue: { getBookingFinancialSummary: () => of(response) } }],
    })
      .overrideComponent(BookingFinanceTabComponent, { set: { styleUrl: undefined, styles: [] } })
      .compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', AR);
    translate.use('ar');
  });

  function render(data: Partial<BookingFinancialSummary>, status: BookingStatus | null = 'completed'): HTMLElement {
    response = summary(data);
    fixture = TestBed.createComponent(BookingFinanceTabComponent);
    const c = fixture.componentInstance;
    c.bookingId = 'b1';
    c.bookingStatus = status;
    c.ngOnChanges({ bookingId: new SimpleChange(null, 'b1', true) });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const earlyRow = (el: HTMLElement) => el.querySelector('[data-testid=finance-early-checkout-row]');
  const discountRow = (el: HTMLElement) => el.querySelector('[data-testid=finance-reduction-row]');

  /** 261209122638241 as the API returns it after REL-0716: 475 early checkout + 50 real discount. */
  const mixed = {
    nights: 2, baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 525, totalRentAmount: 475,
    paidRentAmount: 950, remainingRentAmount: 0, refundDueAmount: 475,
    discountReason: 'EarlyCheckout', earlyCheckoutReductionAmount: 475,
  };

  it('mixed (261209122638241): «− 475 أُسقطت بسبب الخروج المبكر − خصم 50», never «خصم 525»', () => {
    const el = render(mixed);
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − 475.00 أُسقطت بسبب الخروج المبكر − خصم 50.00');
    expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('المُسقَط بسبب الخروج المبكر');
    expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−475');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('الخصم');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('−50');
    expect(el.textContent).not.toContain('525');
  });

  it('mixed: total, paid, remaining and refund are unchanged', () => {
    const el = render(mixed);
    expect(text(el, '.fn-hero-amount')).toContain('475');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
    expect(text(el, '[data-testid=finance-refund-due]')).toContain('475');
  });

  it('early checkout only (reduction = discountAmount): one early-checkout row, no «الخصم» row', () => {
    const el = render({ ...mixed, earlyCheckoutReductionAmount: 525 });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − 525.00 أُسقطت بسبب الخروج المبكر');
    expect(earlyRow(el)).not.toBeNull();
    expect(discountRow(el)).toBeNull();
  });

  it('reason without an amount: the whole reduction is the early checkout', () => {
    const el = render({ ...mixed, earlyCheckoutReductionAmount: null });
    expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−525');
    expect(discountRow(el)).toBeNull();
  });

  it('early-checkout amount above discountAmount: capped, no negative discount', () => {
    const el = render({ ...mixed, earlyCheckoutReductionAmount: 600 });
    expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−525');
    expect(discountRow(el)).toBeNull();
    expect(el.textContent).not.toContain('600');
  });

  it('no reason (real discount, or an early checkout without a settlement): «خصم» as before', () => {
    const el = render({ ...mixed, discountReason: null, earlyCheckoutReductionAmount: null });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 525.00');
    expect(earlyRow(el)).toBeNull();
  });

  it('unknown reason value: ignored, «خصم» as before', () => {
    const el = render({ ...mixed, discountReason: 'Coupon' });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 525.00');
    expect(earlyRow(el)).toBeNull();
  });

  it('older API without the new fields: unchanged', () => {
    const el = render({ ...mixed, discountReason: undefined, earlyCheckoutReductionAmount: undefined });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 525.00');
    expect(earlyRow(el)).toBeNull();
  });

  it('cancelled / no-show booking never shows an early-checkout row, even if a reason is sent', () => {
    const data = { nights: 2, baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 600, totalRentAmount: 400,
      discountReason: 'EarlyCheckout', earlyCheckoutReductionAmount: 600 };
    let el = render(data, 'cancelled');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 600.00');
    expect(earlyRow(el)).toBeNull();

    el = render(data, 'no_show');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 600.00');
    expect(earlyRow(el)).toBeNull();
  });

  it('BUG-4648: 261029045842149 after REL-0925 (1600 − 100 + 400 − 700 = 1200, no reason): early-checkout row −700', () => {
    const el = render({ nights: 2, pricePerNight: 800, baseRentAmount: 1600, discountAmount: 100, additionalFeesAmount: 400,
      discountReason: null, earlyCheckoutReductionAmount: 700, totalRentAmount: 1200, refundDueAmount: 700 }, 'completed');
    expect(text(el, '[data-testid=finance-hero-breakdown]'))
      .toBe('إيجار 1,600.00 − 700.00 أُسقطت بسبب الخروج المبكر − خصم 100.00 + رسوم 400.00');
    expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−700.00');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('−100.00');
    expect(text(el, '.fn-list')).toContain('الرسوم الإضافية');
  });

  it('BUG-4648: 260916082821314 after REL-0925 (675 − 150 = 525, no discount): shows the early checkout, not «ليلتان × 300»', () => {
    const el = render({ nights: 2, pricePerNight: 300, baseRentAmount: 675, discountAmount: 0, additionalFeesAmount: 0,
      discountReason: null, earlyCheckoutReductionAmount: 150, totalRentAmount: 525 }, 'completed');
    expect(text(el, '.fn-hero-label')).toBe('المبلغ الإجمالي');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 675.00 − 150.00 أُسقطت بسبب الخروج المبكر');
    expect(discountRow(el)).toBeNull();
  });

  it('BUG-4648: early-checkout amount the total does not include (sum does not close): ignored', () => {
    const el = render({ ...mixed, discountReason: null, earlyCheckoutReductionAmount: 475 });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 525.00');
    expect(earlyRow(el)).toBeNull();
  });

  it('cancelled booking with total 0 and an early-checkout reason: still the cancellation note', () => {
    const el = render({ baseRentAmount: 1000, additionalFeesAmount: 0, discountAmount: 1000, totalRentAmount: 0,
      discountReason: 'EarlyCheckout', earlyCheckoutReductionAmount: 1000 }, 'cancelled');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('أُلغي الحجز، فلا يوجد مبلغ مستحق');
    expect(earlyRow(el)).toBeNull();
  });
});

describe('BookingFinanceTabComponent (BUG-4648: otherAdjustmentsAmount on its own row)', () => {
  let fixture: ComponentFixture<BookingFinanceTabComponent>;
  let response: BookingFinancialSummary;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BookingFinanceTabComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLoader2, IconAlertCircle, IconInfoCircle })],
      providers: [{ provide: BookingService, useValue: { getBookingFinancialSummary: () => of(response) } }],
    })
      .overrideComponent(BookingFinanceTabComponent, { set: { styleUrl: undefined, styles: [] } })
      .compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', AR);
    translate.use('ar');
  });

  function render(data: Partial<BookingFinancialSummary>, status: BookingStatus | null = 'completed'): HTMLElement {
    response = summary(data);
    fixture = TestBed.createComponent(BookingFinanceTabComponent);
    const c = fixture.componentInstance;
    c.bookingId = 'b1';
    c.bookingStatus = status;
    c.ngOnChanges({ bookingId: new SimpleChange(null, 'b1', true) });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const otherRow = (el: HTMLElement) => el.querySelector('[data-testid=finance-other-adjustments-row]');
  const earlyRow = (el: HTMLElement) => el.querySelector('[data-testid=finance-early-checkout-row]');

  it('261017072447441 (300 + 45 = 345): «تعديلات أخرى 45.00», not «ليلة واحدة × 300»', () => {
    const el = render({ pricePerNight: 300, nights: 1, baseRentAmount: 300, discountAmount: 0, additionalFeesAmount: 0,
      earlyCheckoutReductionAmount: null, otherAdjustmentsAmount: 45, totalRentAmount: 345, paidRentAmount: 6, remainingRentAmount: 339 }, 'confirmed');
    expect(text(el, '.fn-hero-label')).toBe('المبلغ الإجمالي');
    expect(text(el, '.fn-hero-amount')).toBe('345.00');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 300.00 + تعديلات أخرى 45.00');
    const row = text(el, '[data-testid=finance-other-adjustments-row]');
    expect(row).toContain('تعديلات أخرى');
    expect(row).toContain('45.00');
    expect(row).not.toContain('−');
    expect(otherRow(el)?.querySelector('.finance-amount--green')).toBeNull();
    expect(text(el, '.fn-list')).toContain('الإيجار الأساسي');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('339.00');
  });

  it('261027192502723 (1500 − 700 early checkout − 450 = 350): both rows, early checkout no longer dropped', () => {
    const el = render({ nights: 3, pricePerNight: 500, baseRentAmount: 1500, discountAmount: 0, additionalFeesAmount: 0,
      discountReason: null, earlyCheckoutReductionAmount: 700, otherAdjustmentsAmount: -450, totalRentAmount: 350 });
    expect(text(el, '[data-testid=finance-hero-breakdown]'))
      .toBe('إيجار 1,500.00 − 700.00 أُسقطت بسبب الخروج المبكر − تعديلات أخرى 450.00');
    expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−700.00');
    expect(text(el, '[data-testid=finance-other-adjustments-row]')).toContain('−450.00');
    expect(otherRow(el)?.querySelector('.finance-amount--green')).not.toBeNull();
    expect(el.querySelector('[data-testid=finance-reduction-row]')).toBeNull();
  });

  it('261104185539601 (900 − 30 = 870, other null): one discount row, no other-adjustments row', () => {
    const el = render({ nights: 3, pricePerNight: 300, baseRentAmount: 900, discountAmount: 30, additionalFeesAmount: 0,
      otherAdjustmentsAmount: null, totalRentAmount: 870 });
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 900.00 − خصم 30.00');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('−30.00');
    expect(otherRow(el)).toBeNull();
  });

  it('discount + fees + other together (1000 − 100 + 200 + 50 = 1150): every line in order', () => {
    const el = render({ nights: 2, baseRentAmount: 1000, discountAmount: 100, additionalFeesAmount: 200,
      otherAdjustmentsAmount: 50, totalRentAmount: 1150 }, 'checked_in');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 1,000.00 − خصم 100.00 + رسوم 200.00 + تعديلات أخرى 50.00');
    expect(otherRow(el)).not.toBeNull();
  });

  it('field missing (older API) or under 0.01: no row, plain booking unchanged', () => {
    let el = render({ baseRentAmount: 500, discountAmount: 0, additionalFeesAmount: 0, totalRentAmount: 500 }, 'confirmed');
    expect(otherRow(el)).toBeNull();
    expect(text(el, '.fn-hero-label')).toBe('إجمالي الإيجار');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toContain('ليلة واحدة');

    el = render({ baseRentAmount: 500, discountAmount: 0, additionalFeesAmount: 0, otherAdjustmentsAmount: 0.004, totalRentAmount: 500 }, 'confirmed');
    expect(otherRow(el)).toBeNull();
    expect(text(el, '.fn-hero-label')).toBe('إجمالي الإيجار');
  });

  it('early checkout without other still closes as before (regression of 261029045842149)', () => {
    const el = render({ nights: 2, pricePerNight: 800, baseRentAmount: 1600, discountAmount: 100, additionalFeesAmount: 400,
      discountReason: null, earlyCheckoutReductionAmount: 700, otherAdjustmentsAmount: null, totalRentAmount: 1200 });
    expect(text(el, '[data-testid=finance-hero-breakdown]'))
      .toBe('إيجار 1,600.00 − 700.00 أُسقطت بسبب الخروج المبكر − خصم 100.00 + رسوم 400.00');
    expect(earlyRow(el)).not.toBeNull();
    expect(otherRow(el)).toBeNull();
  });

  describe('REL-1058 retest: API sends discountReason "EarlyCheckout" as a flag next to the real discount', () => {
    it('261029045842149 (1600 − 700 − 100 + 400 = 1200): −700 early checkout and «الخصم −100», not «100 أُسقطت»', () => {
      const el = render({ nights: 2, pricePerNight: 800, baseRentAmount: 1600, discountAmount: 100, additionalFeesAmount: 400,
        discountReason: 'EarlyCheckout', earlyCheckoutReductionAmount: 700, otherAdjustmentsAmount: null, totalRentAmount: 1200 });
      expect(text(el, '[data-testid=finance-hero-breakdown]'))
        .toBe('إيجار 1,600.00 − 700.00 أُسقطت بسبب الخروج المبكر − خصم 100.00 + رسوم 400.00');
      expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−700.00');
      expect(text(el, '[data-testid=finance-reduction-row]')).toContain('الخصم');
      expect(text(el, '[data-testid=finance-reduction-row]')).toContain('−100.00');
    });

    it('261027192502723 (1500 − 700 − 450 = 350): early checkout row −700 next to «تعديلات أخرى −450»', () => {
      const el = render({ nights: 3, pricePerNight: 500, baseRentAmount: 1500, discountAmount: 0, additionalFeesAmount: 0,
        discountReason: 'EarlyCheckout', earlyCheckoutReductionAmount: 700, otherAdjustmentsAmount: -450, totalRentAmount: 350 });
      expect(text(el, '[data-testid=finance-hero-breakdown]'))
        .toBe('إيجار 1,500.00 − 700.00 أُسقطت بسبب الخروج المبكر − تعديلات أخرى 450.00');
      expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−700.00');
      expect(el.querySelector('[data-testid=finance-reduction-row]')).toBeNull();
    });

    it('260916082821314 (600 − 150 + 75 = 525): early checkout row −150 next to «تعديلات أخرى 75»', () => {
      const el = render({ nights: 2, pricePerNight: 300, baseRentAmount: 600, discountAmount: 0, additionalFeesAmount: 0,
        discountReason: 'EarlyCheckout', earlyCheckoutReductionAmount: 150, otherAdjustmentsAmount: 75,
        totalRentAmount: 525, paidRentAmount: 375, remainingRentAmount: 150 });
      expect(text(el, '[data-testid=finance-hero-breakdown]'))
        .toBe('إيجار 600.00 − 150.00 أُسقطت بسبب الخروج المبكر + تعديلات أخرى 75.00');
      expect(text(el, '[data-testid=finance-early-checkout-row]')).toContain('−150.00');
      expect(text(el, '[data-testid=finance-other-adjustments-row]')).toContain('75.00');
      expect(text(el, '[data-testid=finance-remaining]')).toBe('150.00');
    });
  });

  it('cancelled booking with total 0: the cancellation note only, no other-adjustments row', () => {
    const el = render({ baseRentAmount: 500, discountAmount: 500, additionalFeesAmount: 0, otherAdjustmentsAmount: 20, totalRentAmount: 0 }, 'cancelled');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('أُلغي الحجز، فلا يوجد مبلغ مستحق');
    expect(otherRow(el)).toBeNull();
  });
});

describe('BookingFinanceTabComponent (BUG-3933: unit without a deposit)', () => {
  let fixture: ComponentFixture<BookingFinanceTabComponent>;
  let response: BookingFinancialSummary;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BookingFinanceTabComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLoader2, IconAlertCircle, IconInfoCircle })],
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
    c.bookingId = 'b1';
    c.bookingStatus = status;
    c.ngOnChanges({ bookingId: new SimpleChange(null, 'b1', true) });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const noneNote = (el: HTMLElement) => el.querySelector('[data-testid=finance-deposit-none]');
  const remainingRow = (el: HTMLElement) => el.querySelector('[data-testid=finance-deposit-remaining]');
  const closedNote = (el: HTMLElement) => el.querySelector('[data-testid=finance-deposit-closed-note]');

  /** 261210061445673 (unit Qathlthq) as the API returns it: no deposit, amounts null. */
  const noDeposit = { unitHasDeposit: false, requiredDepositAmount: null, paidDepositAmount: null, remainingDepositAmount: null };

  it('unit without a deposit (261210061445673): «لا يوجد مبلغ تأمين لهذه الوحدة», no 0 / 0 / 0 rows', () => {
    const el = render(noDeposit, 'confirmed');
    expect(text(el, '[data-testid=finance-deposit-none]')).toBe('لا يوجد مبلغ تأمين لهذه الوحدة');
    expect(remainingRow(el)).toBeNull();
    expect(closedNote(el)).toBeNull();
  });

  it('unit without a deposit, booking cancelled: no «فلا يُطلب تأمين» note, only the no-deposit line', () => {
    const el = render({ ...noDeposit, depositCollectionClosed: true }, 'cancelled');
    expect(noneNote(el)).not.toBeNull();
    expect(closedNote(el)).toBeNull();
  });

  it('unit with an unpaid deposit (regression): the three rows, no no-deposit line', () => {
    const el = render({ unitHasDeposit: true, requiredDepositAmount: 1000, paidDepositAmount: 0, remainingDepositAmount: 1000 });
    expect(noneNote(el)).toBeNull();
    expect(text(el, '[data-testid=finance-deposit-remaining]')).toContain('1,000');
  });

  it('unit with a deposit of 0 sent as unitHasDeposit true: rows kept, as the API says there is one', () => {
    const el = render({ unitHasDeposit: true, requiredDepositAmount: 0, paidDepositAmount: 0, remainingDepositAmount: 0 });
    expect(noneNote(el)).toBeNull();
    expect(remainingRow(el)).not.toBeNull();
  });

  it('older API without unitHasDeposit: rows shown as before', () => {
    const el = render({ unitHasDeposit: undefined as unknown as boolean, requiredDepositAmount: 500, paidDepositAmount: 0, remainingDepositAmount: 500 });
    expect(noneNote(el)).toBeNull();
    expect(text(el, '[data-testid=finance-deposit-remaining]')).toContain('500');
  });

  it('unit dropped its deposit after the guest paid one: the paid amount is not hidden', () => {
    const el = render({ unitHasDeposit: false, requiredDepositAmount: 300, paidDepositAmount: 300, remainingDepositAmount: 0 });
    expect(noneNote(el)).toBeNull();
    expect(remainingRow(el)).not.toBeNull();
    expect(el.textContent).toContain('300');
  });

  it('BUG-4499: deposit amounts show two decimals', () => {
    const el = render({ unitHasDeposit: true, requiredDepositAmount: 1000, paidDepositAmount: 250.5, remainingDepositAmount: 749.5 });
    expect(text(el, '[data-testid=finance-deposit-remaining]')).toContain('749.50');
    expect(el.textContent).toContain('1,000.00');
    expect(el.textContent).toContain('250.50');
  });

  it('rent section is unchanged for a unit without a deposit', () => {
    const el = render({ ...noDeposit, totalRentAmount: 500, paidRentAmount: 500, remainingRentAmount: 0 }, 'completed');
    expect(text(el, '.fn-hero-amount')).toContain('500');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
  });
});

describe('BookingFinanceTabComponent (BUG-4499: amounts always show two decimals, like the list)', () => {
  let fixture: ComponentFixture<BookingFinanceTabComponent>;
  let response: BookingFinancialSummary;
  let translate: TranslateService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BookingFinanceTabComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLoader2, IconAlertCircle, IconInfoCircle })],
      providers: [{ provide: BookingService, useValue: { getBookingFinancialSummary: () => of(response) } }],
    })
      .overrideComponent(BookingFinanceTabComponent, { set: { styleUrl: undefined, styles: [] } })
      .compileComponents();

    translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', AR);
    translate.use('ar');
  });

  function render(data: Partial<BookingFinancialSummary>, status: BookingStatus | null): HTMLElement {
    response = summary(data);
    fixture = TestBed.createComponent(BookingFinanceTabComponent);
    const c = fixture.componentInstance;
    c.bookingId = 'b1';
    c.bookingStatus = status;
    c.ngOnChanges({ bookingId: new SimpleChange(null, 'b1', true) });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const values = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.finance-amount-value')).map(v => v.textContent?.replace(/\s+/g, ' ').trim() ?? '');

  it('ar, 261210083424350 (345 − 34.5 = 310.5, paid): 310.50 / 345.00 / −34.50 / 0.00', () => {
    const el = render({ pricePerNight: 345, nights: 1, baseRentAmount: 345, additionalFeesAmount: 0, discountAmount: 34.5,
      totalRentAmount: 310.5, paidRentAmount: 310.5, remainingRentAmount: 0 }, 'no_show');
    expect(text(el, '.fn-hero-amount')).toBe('310.50');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
    expect(text(el, '[data-testid=finance-reduction-row]')).toContain('−34.50');
    expect(text(el, '[data-testid=finance-hero-breakdown]')).toBe('إيجار 345.00 − خصم 34.50');
    expect(text(el, '.fn-list')).toContain('ليلة واحدة × 345.00 ريال');
    for (const v of values(el)) expect(v).toMatch(/^−?[0-9,]+\.[0-9]{2}$/);
  });

  it('en, 261009142957277 (cancelled, total 0, paid 648.7 refunded): 0.00 / 648.70', () => {
    translate.use('en');
    const el = render({ pricePerNight: 648.7, nights: 1, baseRentAmount: 648.7, additionalFeesAmount: 0, discountAmount: 648.7,
      totalRentAmount: 0, paidRentAmount: 648.7, remainingRentAmount: 0, refundDueAmount: 648.7 }, 'cancelled');
    expect(text(el, '.fn-hero-amount')).toBe('0.00');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('0.00');
    expect(text(el, '[data-testid=finance-refund-due]')).toContain('648.70');
    const v = values(el);
    expect(v).toContain('648.70');
    expect(v).not.toContain('648.7');
    expect(v).not.toContain('0');
    for (const x of v) expect(x).toMatch(/^−?[0-9,]+\.[0-9]{2}$/);
  });

  it('large amounts keep the thousands separator: 12,500.00', () => {
    const el = render({ pricePerNight: 12500, baseRentAmount: 12500, totalRentAmount: 12500, paidRentAmount: 0, remainingRentAmount: 12500 }, 'confirmed');
    expect(text(el, '.fn-hero-amount')).toBe('12,500.00');
    expect(text(el, '[data-testid=finance-remaining]')).toBe('12,500.00');
  });

  it('a missing amount shows «-» instead of breaking the tab', () => {
    render({}, 'confirmed');
    expect(fixture.componentInstance.formatAmount(null)).toBe('-');
    expect(fixture.componentInstance.formatAmount(undefined)).toBe('-');
  });
});
