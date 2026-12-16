import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { BookingActivityLogApiItem } from '../../interfaces/booking.model';
import { BookingLogTabComponent } from './booking-log-tab.component';

describe('BookingLogTabComponent — reason / details per row (BUG-4181)', () => {
  let component: BookingLogTabComponent;
  let translate: TranslateService;

  const row = (p: Partial<BookingActivityLogApiItem> = {}): BookingActivityLogApiItem => ({
    actionKey: 'BOOKING_CANCELLED',
    label: 'تم إلغاء الحجز',
    actorName: 'Admin One',
    source: 'Admin',
    atUtc: '2026-12-16T09:40:00Z',
    ...p,
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [{ provide: BookingService, useValue: { getBookingActivityLog: () => of([]) } }],
    });
    translate = TestBed.inject(TranslateService);
    translate.use('ar');
    component = TestBed.runInInjectionContext(() => new BookingLogTabComponent());
  });

  it('older API (no details fields): same as before, no detail line', () => {
    const v = component.mapActivity(row());
    expect(v.title).toBe('تم إلغاء الحجز');
    expect(v.details).toBeNull();
    expect(v.actor).toBe('Admin One');
  });

  it('shows the reason in the UI language', () => {
    const item = row({ details: 'raw', detailsAr: 'طلب الضيف', detailsEn: 'Guest asked' });
    expect(component.mapActivity(item).details).toBe('طلب الضيف');
    translate.use('en');
    expect(component.mapActivity(item).details).toBe('Guest asked');
  });

  it('falls back to the Accept-Language details when the language one is empty', () => {
    translate.use('en');
    expect(component.mapActivity(row({ details: 'دفعة 500 ر.س', detailsEn: '  ' })).details).toBe('دفعة 500 ر.س');
  });

  it('uses labelAr / labelEn for the title, else label', () => {
    translate.use('en');
    expect(component.mapActivity(row({ labelEn: 'Booking cancelled' })).title).toBe('Booking cancelled');
    expect(component.mapActivity(row({ labelEn: null })).title).toBe('تم إلغاء الحجز');
  });

  it('never repeats the title as the detail line', () => {
    expect(component.mapActivity(row({ details: 'تم إلغاء الحجز' })).details).toBeNull();
  });

  // Real reply, booking 261213091600763 (13/12): no reason typed, the core sent its default summary.
  it('hides the generic summary that only restates the title', () => {
    const cancelled = row({
      label: 'إلغاء حجز', labelAr: 'إلغاء حجز', labelEn: 'Booking cancelled',
      details: 'تم إلغاء حجز', detailsAr: 'تم إلغاء حجز', detailsEn: 'Booking was cancelled',
    });
    expect(component.mapActivity(cancelled).details).toBeNull();
    expect(component.mapActivity(row({ labelAr: 'إنشاء حجز', detailsAr: 'تم إنشاء الحجز' })).details).toBeNull();
    translate.use('en');
    expect(component.mapActivity(cancelled).details).toBeNull();
  });

  it('keeps a real reason or payment summary', () => {
    expect(component.mapActivity(row({ labelAr: 'إلغاء حجز', detailsAr: 'طلب الضيف إلغاء الحجز لظرف طارئ' })).details)
      .toBe('طلب الضيف إلغاء الحجز لظرف طارئ');
    translate.use('en');
    expect(component.mapActivity(row({ labelEn: 'Payment recorded', detailsEn: 'Cash payment of 500 SAR' })).details)
      .toBe('Cash payment of 500 SAR');
  });

  it('empty / null details → no detail line', () => {
    expect(component.mapActivity(row({ details: '', detailsAr: null })).details).toBeNull();
  });
});
