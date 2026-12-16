import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange, Type } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Observable, Subject, of, throwError } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconClipboardOff, IconHistory, IconInfoCircle, IconLoader2 } from 'angular-tabler-icons/icons';
import { BookingService } from '../services/booking.service';
import { BookingFinancialSummary, BookingServiceRequestListResponse } from '../interfaces/booking.model';
import { BookingFinanceTabComponent } from './booking-finance-tab/booking-finance-tab.component';
import { BookingServicesTabComponent } from './booking-services-tab/booking-services-tab.component';
import { BookingLogTabComponent } from './booking-log-tab/booking-log-tab.component';

/**
 * BUG-4148: a failed finance / services / log request says what failed (not «تعذر تحميل تفاصيل
 * الحجز», the booking itself is loaded and shown above the tab) and offers «إعادة المحاولة».
 */
const AR = {
  d3: { bookings: { detail: {
    loadError: 'تعذر تحميل تفاصيل الحجز',
    retry: 'إعادة المحاولة',
    financeTab: { loadError: 'تعذّر تحميل الملخص المالي', noDeposit: 'لا يوجد مبلغ تأمين لهذه الوحدة' },
    servicesTab: { loadError: 'تعذّر تحميل طلبات الخدمة', empty: 'لا توجد طلبات خدمة' },
    logTab: { loadError: 'تعذّر تحميل سجل الحجز', empty: 'لا يوجد سجل نشاط' },
  } } },
};

const FINANCE_OK: BookingFinancialSummary = {
  bookingId: 'b1', bookingNumber: '1', currencyCode: 'SAR',
  pricePerNight: 500, nights: 1,
  totalRentAmount: 500, paidRentAmount: 0, remainingRentAmount: 500,
  unitHasDeposit: false, requiredDepositAmount: 0, paidDepositAmount: 0, remainingDepositAmount: 0,
} as BookingFinancialSummary;

const SERVICES_EMPTY: BookingServiceRequestListResponse = { data: [], totalCount: 0, page: 1, nextPage: null, totalPages: 0 };

const serverError = () => throwError(() => ({ status: 500 }));

interface TabCase {
  name: string;
  component: Type<{ bookingId: string | null; ngOnChanges: (c: any) => void }>;
  method: keyof BookingService;
  ok: () => Observable<unknown>;
  testId: string;
  message: string;
  /** Text only the loaded state shows. */
  loadedSelector: string;
}

const CASES: TabCase[] = [
  {
    name: 'finance', component: BookingFinanceTabComponent as any, method: 'getBookingFinancialSummary',
    ok: () => of(FINANCE_OK), testId: 'finance', message: 'تعذّر تحميل الملخص المالي', loadedSelector: '.fn-hero',
  },
  {
    name: 'services', component: BookingServicesTabComponent as any, method: 'getBookingServiceRequests',
    ok: () => of(SERVICES_EMPTY), testId: 'services', message: 'تعذّر تحميل طلبات الخدمة', loadedSelector: '.detail-section',
  },
  {
    name: 'log', component: BookingLogTabComponent as any, method: 'getBookingActivityLog',
    ok: () => of([]), testId: 'log', message: 'تعذّر تحميل سجل الحجز', loadedSelector: '.detail-section',
  },
];

describe('Booking drawer tabs — load error and retry (BUG-4148)', () => {
  CASES.forEach(tc => {
    describe(`${tc.name} tab`, () => {
      let fixture: ComponentFixture<any>;
      let calls: Observable<unknown>[];
      let callCount: number;

      beforeEach(async () => {
        calls = [];
        callCount = 0;
        const service = {
          [tc.method]: () => {
            const next = calls[callCount] ?? tc.ok();
            callCount++;
            return next;
          },
        };

        await TestBed.configureTestingModule({
          imports: [
            tc.component,
            TranslateModule.forRoot(),
            TablerIconsModule.pick({ IconLoader2, IconAlertCircle, IconInfoCircle, IconClipboardOff, IconHistory }),
          ],
          providers: [{ provide: BookingService, useValue: service }],
        })
          .overrideComponent(tc.component, { set: { styleUrl: undefined, styles: [] } })
          .compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('ar', AR);
        translate.use('ar');
      });

      function open(bookingId = 'b1'): HTMLElement {
        fixture = TestBed.createComponent(tc.component);
        const c = fixture.componentInstance;
        c.bookingId = bookingId;
        c.ngOnChanges({ bookingId: new SimpleChange(null, bookingId, true) });
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
      }

      const q = (el: HTMLElement, id: string) => el.querySelector(`[data-testid=${id}]`) as HTMLElement | null;

      it('500 → its own message (not the drawer one) and a retry button', () => {
        calls = [serverError()];
        const el = open();
        const box = q(el, `${tc.testId}-load-error`);
        expect(box).not.toBeNull();
        expect(box!.getAttribute('role')).toBe('alert');
        expect(box!.textContent).toContain(tc.message);
        expect(box!.textContent).not.toContain('تعذر تحميل تفاصيل الحجز');
        expect(q(el, `${tc.testId}-retry`)?.textContent?.trim()).toBe('إعادة المحاولة');
      });

      it('retry asks the API again and shows the data when it works', () => {
        calls = [serverError(), tc.ok()];
        const el = open();
        expect(callCount).toBe(1);

        q(el, `${tc.testId}-retry`)!.click();
        fixture.detectChanges();

        expect(callCount).toBe(2);
        expect(q(el, `${tc.testId}-load-error`)).toBeNull();
        expect(el.querySelector(tc.loadedSelector)).not.toBeNull();
      });

      it('retry that fails again keeps the message and the button', () => {
        calls = [serverError(), serverError()];
        const el = open();
        q(el, `${tc.testId}-retry`)!.click();
        fixture.detectChanges();

        expect(callCount).toBe(2);
        expect(q(el, `${tc.testId}-load-error`)).not.toBeNull();
        expect(q(el, `${tc.testId}-retry`)).not.toBeNull();
      });

      it('a late reply from an earlier request does not override the newer one', () => {
        const late = new Subject<unknown>();
        calls = [late, tc.ok()];
        open();
        fixture.componentInstance.retry();
        fixture.detectChanges();

        // The first request fails after the retry already succeeded: it must be ignored.
        late.error({ status: 500 });
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(q(el, `${tc.testId}-load-error`)).toBeNull();
        expect(el.querySelector(tc.loadedSelector)).not.toBeNull();
      });

      it('loaded state has no error box (nothing changed when the API works)', () => {
        const el = open();
        expect(q(el, `${tc.testId}-load-error`)).toBeNull();
        expect(el.querySelector(tc.loadedSelector)).not.toBeNull();
      });
    });
  });
});
