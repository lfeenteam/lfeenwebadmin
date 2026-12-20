import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of, throwError } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { PermissionService } from '../../../../services/permission.service';
import { CANCEL_REASON_MAX_LENGTH } from '../../interfaces/booking.model';
import { CancelBookingDialogComponent, CancelBookingDialogData, CANCEL_BOOKING_ERRORS } from './cancel-booking-dialog.component';

const DLG = 'd3.bookings.cancelBookingDialog.';
const ERR = DLG + 'errors.';
const FR = DLG + 'fullRefund.';

describe('CancelBookingDialogComponent — cancel error codes (BUG-4094)', () => {
  const data: CancelBookingDialogData = { bookingId: '23befece-0000-0000-0000-000000000000', bookingNumber: '261210061445673' };
  let service: jasmine.SpyObj<BookingService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let dialogRef: jasmine.SpyObj<MatDialogRef<CancelBookingDialogComponent>>;
  let component: CancelBookingDialogComponent;

  const failWith = (status: number, errorCode?: string, extra: object = {}) =>
    service.cancelBooking.and.returnValue(throwError(() => ({ status, error: errorCode ? { errorCode, ...extra } : null })));

  const create = (canFullRefund = true) => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: BookingService, useValue: service },
        { provide: ToastrService, useValue: toastr },
        { provide: PermissionService, useValue: { has: () => canFullRefund } },
      ],
    });
    // Only the class logic is under test here, so the template isn't rendered.
    component = TestBed.runInInjectionContext(() => new CancelBookingDialogComponent());
    component.reason = 'الضيف طلب الإلغاء هاتفيًا';
  };

  const turnOnFullRefund = () => {
    component.onFullRefundToggle(true);
    component.faultClassification = 2;
  };

  beforeEach(() => {
    service = jasmine.createSpyObj<BookingService>('BookingService', ['cancelBooking']);
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['error', 'success']);
    dialogRef = jasmine.createSpyObj('MatDialogRef', { close: undefined, backdropClick: NEVER, keydownEvents: NEVER });
    create();
  });

  // The booking itself can't be cancelled from here: say why, then close so the list refreshes.
  for (const [status, code, key] of [
    [400, 'BOOKING_ALREADY_CHECKED_IN', ERR + 'alreadyCheckedIn'],
    [403, 'FORBIDDEN', ERR + 'hostBooking'],
    [404, 'BOOKING_NOT_FOUND', ERR + 'notFound'],
    [404, 'NOT_FOUND', ERR + 'notFound'],
  ] as [number, string, string][]) {
    for (const fullRefund of [false, true]) {
      it(`${code} (fullRefund=${fullRefund}): toasts the reason and closes so the list refreshes`, () => {
        if (fullRefund) turnOnFullRefund();
        failWith(status, code);
        component.confirm();
        expect(toastr.error).toHaveBeenCalledOnceWith(key);
        expect(dialogRef.close).toHaveBeenCalledOnceWith(true);
      });
    }
  }

  it('BOOKING_NOT_CANCELLABLE with a known holdStatus names the status', () => {
    failWith(400, 'BOOKING_NOT_CANCELLABLE', { data: { holdStatus: 'Expired' } });
    component.confirm();
    // With no translations loaded instant() returns the key, so the message is the status key.
    expect(toastr.error).toHaveBeenCalledOnceWith(ERR + 'notCancellableStatus');
    expect(dialogRef.close).toHaveBeenCalledOnceWith(true);
  });

  for (const holdStatus of [undefined, null, 'SomethingNew', 'Unknown', 'all', 42]) {
    it(`BOOKING_NOT_CANCELLABLE with holdStatus ${JSON.stringify(holdStatus)} keeps the general reason`, () => {
      failWith(400, 'BOOKING_NOT_CANCELLABLE', { data: holdStatus === undefined ? null : { holdStatus } });
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith(ERR + 'notCancellable');
      expect(dialogRef.close).toHaveBeenCalledOnceWith(true);
    });
  }

  // Something entered is wrong: say so and keep the dialog open to fix it.
  for (const [code, key, fullRefund] of [
    ['CANCELLATION_REASON_REQUIRED', DLG + 'reasonRequiredError', false],
    ['CANCELLATION_REASON_TOO_LONG', ERR + 'reasonTooLong', false],
    ['FAULT_CLASSIFICATION_REQUIRED', FR + 'faultRequired', true],
    ['FULL_REFUND_NOTE_TOO_SHORT', FR + 'reasonTooShort', true],
    ['FULL_REFUND_PERMISSION_REQUIRED', FR + 'forbidden', true],
  ] as [string, string, boolean][]) {
    it(`${code}: shows the reason and keeps the dialog open`, () => {
      if (fullRefund) turnOnFullRefund();
      failWith(code === 'FULL_REFUND_PERMISSION_REQUIRED' ? 403 : 400, code);
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith(key);
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(component.submitting).toBeFalse();
    });
  }

  it('the full-refund permission error is not mistaken for a host booking, and the other way round', () => {
    turnOnFullRefund();
    failWith(403, 'FORBIDDEN');
    component.confirm();
    expect(toastr.error).toHaveBeenCalledOnceWith(ERR + 'hostBooking');
  });

  for (const code of [undefined, 'SOMETHING_NEW', 'toString', 'VALIDATION_ERROR']) {
    it(`unknown code ${JSON.stringify(code)}: keeps the generic toast and the dialog open`, () => {
      failWith(500, code);
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith('d3.toast.errorOp');
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(component.submitting).toBeFalse();
    });
  }

  describe('an API without the BUG-4094 codes still gets the full-refund messages', () => {
    beforeEach(() => turnOnFullRefund());

    it('empty 403 → no permission for a full refund', () => {
      service.cancelBooking.and.returnValue(throwError(() => ({ status: 403, error: null })));
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith(FR + 'forbidden');
    });

    it('VALIDATION_ERROR about the classification', () => {
      service.cancelBooking.and.returnValue(throwError(() => ({
        status: 400, error: { errorCode: 'VALIDATION_ERROR', message: 'Fault classification is required.' },
      })));
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith(FR + 'faultRequired');
    });
  });

  describe('CANCELLATION_POLICY_REJECTED (BUG-4557)', () => {
    const POLICY_MSG = 'لا يمكن إلغاء الحجز لعدم وجود سياسة إلغاء مقبولة.';

    it('shows the server reason, keeps the dialog open and remembers it for the inline banner', () => {
      failWith(400, 'CANCELLATION_POLICY_REJECTED', { message: `  ${POLICY_MSG}  ` });
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith(POLICY_MSG);
      expect(component.policyRejection).toBe(POLICY_MSG);
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(component.submitting).toBeFalse();
    });

    for (const message of [undefined, null, '', '   ', 42]) {
      it(`message ${JSON.stringify(message)}: falls back to the policy key`, () => {
        failWith(400, 'CANCELLATION_POLICY_REJECTED', message === undefined ? {} : { message });
        component.confirm();
        expect(toastr.error).toHaveBeenCalledOnceWith(ERR + 'policyRejected');
        expect(component.policyRejection).toBe(ERR + 'policyRejected');
        expect(dialogRef.close).not.toHaveBeenCalled();
      });
    }

    it('without the full-refund permission it still shows the reason and stays open', () => {
      TestBed.resetTestingModule();
      create(false);
      failWith(400, 'CANCELLATION_POLICY_REJECTED', { message: POLICY_MSG });
      component.confirm();
      expect(component.canFullRefund).toBeFalse();
      expect(toastr.error).toHaveBeenCalledOnceWith(POLICY_MSG);
      expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it('the next attempt clears the old reason and the full refund then succeeds', () => {
      failWith(400, 'CANCELLATION_POLICY_REJECTED', { message: POLICY_MSG });
      component.confirm();
      expect(component.policyRejection).toBe(POLICY_MSG);

      turnOnFullRefund();
      component.reason = 'خطأ من المضيف في التسعير';
      service.cancelBooking.and.returnValue(NEVER);
      component.confirm();
      expect(component.policyRejection).toBeNull();
      expect(service.cancelBooking).toHaveBeenCalledWith(
        data.bookingId, 'خطأ من المضيف في التسعير', { fullRefund: true, faultClassification: 2 });
    });

    it('any other error does not leave a policy reason behind', () => {
      failWith(400, 'CANCELLATION_REASON_TOO_LONG');
      component.confirm();
      expect(component.policyRejection).toBeNull();
    });
  });

  it('maps every code the cancel endpoint returns', () => {
    expect(Object.keys(CANCEL_BOOKING_ERRORS).sort()).toEqual([
      'BOOKING_ALREADY_CHECKED_IN', 'BOOKING_NOT_CANCELLABLE', 'BOOKING_NOT_FOUND',
      'CANCELLATION_POLICY_REJECTED', 'CANCELLATION_REASON_REQUIRED', 'CANCELLATION_REASON_TOO_LONG', 'FAULT_CLASSIFICATION_REQUIRED',
      'FORBIDDEN', 'FULL_REFUND_NOTE_TOO_SHORT', 'FULL_REFUND_PERMISSION_REQUIRED', 'NOT_FOUND',
    ]);
  });

  describe('reason length (max 500)', () => {
    it('a reason over the limit is never sent', () => {
      component.reason = 'x'.repeat(CANCEL_REASON_MAX_LENGTH + 1);
      expect(component.canSubmit).toBeFalse();
      component.confirm();
      expect(service.cancelBooking).not.toHaveBeenCalled();
      expect(toastr.error).toHaveBeenCalledOnceWith(ERR + 'reasonTooLong');
    });

    it('exactly 500 characters (spaces around it trimmed) is sent', () => {
      service.cancelBooking.and.returnValue(of(undefined));
      const reason = 'x'.repeat(CANCEL_REASON_MAX_LENGTH);
      component.reason = `  ${reason}  `;
      expect(component.canSubmit).toBeTrue();
      component.confirm();
      expect(service.cancelBooking).toHaveBeenCalledOnceWith(data.bookingId, reason, undefined);
    });
  });

  it('success is unchanged: normal cancel sends the same body, toasts and closes', () => {
    service.cancelBooking.and.returnValue(of(undefined));
    component.confirm();
    expect(service.cancelBooking).toHaveBeenCalledOnceWith(data.bookingId, 'الضيف طلب الإلغاء هاتفيًا', undefined);
    expect(toastr.success).toHaveBeenCalledOnceWith('d3.toast.successOp');
    expect(dialogRef.close).toHaveBeenCalledOnceWith(true);
  });

  it('success is unchanged: full refund still sends the override', () => {
    service.cancelBooking.and.returnValue(of(undefined));
    turnOnFullRefund();
    component.confirm();
    expect(service.cancelBooking).toHaveBeenCalledOnceWith(
      data.bookingId, 'الضيف طلب الإلغاء هاتفيًا', { fullRefund: true, faultClassification: 2 });
  });
});

describe('CancelBookingDialogComponent — reason field (BUG-4094)', () => {
  const render = (canFullRefund = false) => {
    TestBed.configureTestingModule({
      imports: [CancelBookingDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideNoopAnimations(),
        { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', { close: undefined, backdropClick: NEVER, keydownEvents: NEVER }) },
        { provide: MAT_DIALOG_DATA, useValue: { bookingId: 'b-1', bookingNumber: '1' } },
        { provide: BookingService, useValue: jasmine.createSpyObj('BookingService', ['cancelBooking']) },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success']) },
        { provide: PermissionService, useValue: { has: () => canFullRefund } },
      ],
    });
    const fixture = TestBed.createComponent(CancelBookingDialogComponent);
    fixture.detectChanges();
    return fixture;
  };

  it('the textarea is capped at 500 characters', () => {
    const textarea = render().nativeElement.querySelector('textarea.reason-textarea') as HTMLTextAreaElement;
    expect(textarea.maxLength).toBe(CANCEL_REASON_MAX_LENGTH);
  });

  it('the counter shows on a normal cancel too, not only with a full refund', () => {
    const fixture = render();
    expect(fixture.nativeElement.querySelector('.reason-counter')?.textContent).toContain(DLG + 'reasonCounter');
  });

  it('with a full refund the counter shows the minimum as well', () => {
    const fixture = render(true);
    fixture.componentInstance.onFullRefundToggle(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.reason-counter')?.textContent).toContain(FR + 'reasonCounter');
  });
});
