import { TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { ChangeUnitDialogComponent, ChangeUnitDialogData, CHANGE_UNIT_ERRORS } from './change-unit-dialog.component';

describe('ChangeUnitDialogComponent — change-unit error codes (BUG-3894)', () => {
  const data: ChangeUnitDialogData = {
    bookingId: 'f69572e0-0000-0000-0000-000000000000',
    bookingNumber: '261209130414775',
    currentUnitId: 44,
    propertyId: 7,
  };
  const ERR = 'd3.bookings.changeUnitDialog.errors.';
  let service: jasmine.SpyObj<BookingService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let dialogRef: jasmine.SpyObj<MatDialogRef<ChangeUnitDialogComponent>>;
  let component: ChangeUnitDialogComponent;

  const failWith = (status: number, errorCode?: string) =>
    service.changeBookingUnit.and.returnValue(throwError(() => ({ status, error: errorCode ? { errorCode } : null })));

  beforeEach(() => {
    service = jasmine.createSpyObj<BookingService>('BookingService', ['getPublishedUnits', 'changeBookingUnit']);
    service.getPublishedUnits.and.returnValue(of([
      { id: 44, name: 'Current', propertyId: 7 },
      { id: 45, name: 'غرفه اميره - فندق تاليا', propertyId: 7 },
    ]));
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['error', 'success']);
    dialogRef = jasmine.createSpyObj('MatDialogRef', ['close']);
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: BookingService, useValue: service },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    // Only the class logic is under test, so the template isn't rendered.
    component = TestBed.runInInjectionContext(() => new ChangeUnitDialogComponent());
    component.ngOnInit();
    component.selectedUnitId = 45;
  });

  const unitCodes: [string, string][] = [
    ['CONFLICT', ERR + 'conflict'],
    ['UNIT_NOT_AVAILABLE', ERR + 'unitNotAvailable'],
    ['BOOKING_ADULT_CAPACITY_EXCEEDED', ERR + 'adultCapacity'],
    ['BOOKING_CHILDREN_CAPACITY_EXCEEDED', ERR + 'childrenCapacity'],
    ['UNIT_LOCKED', ERR + 'unitLocked'],
    ['SAME_UNIT', ERR + 'sameUnit'],
    ['LISTING_BANNED', 'd3.listingBan.errors.targetUnitBanned'],
    ['FORBIDDEN', ERR + 'forbidden'],
    ['NOT_FOUND', ERR + 'notFound'],
  ];
  for (const [code, key] of unitCodes) {
    it(`${code}: shows the reason inline and keeps the dialog open`, () => {
      failWith(code === 'NOT_FOUND' ? 404 : code === 'FORBIDDEN' ? 403 : 409, code);
      component.confirm();
      expect(component.errorKey).toBe(key);
      expect(toastr.error).not.toHaveBeenCalled();
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(component.submitting).toBeFalse();
    });
  }

  for (const [code, key] of [
    ['BOOKING_ALREADY_CHECKED_IN', ERR + 'alreadyCheckedIn'],
    ['BOOKING_NOT_CHANGEABLE', ERR + 'notChangeable'],
  ]) {
    it(`${code}: toasts the reason and closes so the list refreshes`, () => {
      failWith(409, code);
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith(key);
      expect(dialogRef.close).toHaveBeenCalledOnceWith(true);
      expect(component.errorKey).toBeNull();
    });
  }

  for (const code of [undefined, 'SOMETHING_NEW', 'toString', 'UNIT_NOT_FOUND', 'DIFFERENT_PROPERTY']) {
    it(`unknown code ${JSON.stringify(code)}: keeps the generic toast`, () => {
      failWith(500, code);
      component.confirm();
      expect(toastr.error).toHaveBeenCalledOnceWith('d3.toast.errorOp');
      expect(component.errorKey).toBeNull();
      expect(dialogRef.close).not.toHaveBeenCalled();
    });
  }

  it('clears the inline error when another unit is picked', () => {
    failWith(409, 'CONFLICT');
    component.confirm();
    expect(component.errorKey).not.toBeNull();
    component.onUnitChange();
    expect(component.errorKey).toBeNull();
  });

  it('success still shows the price summary', () => {
    service.changeBookingUnit.and.returnValue(of({ priceDifference: 0 } as any));
    component.confirm();
    expect(service.changeBookingUnit).toHaveBeenCalledOnceWith(data.bookingId, 45, '');
    expect(component.result).not.toBeNull();
    expect(component.errorKey).toBeNull();
  });

  it('success keeps accessResendRequired so the notice can show (BUG-4181)', () => {
    service.changeBookingUnit.and.returnValue(of({ priceDifference: 0, accessResendRequired: true } as any));
    component.confirm();
    expect(component.result?.accessResendRequired).toBeTrue();
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('maps no code the server does not send', () => {
    expect(Object.keys(CHANGE_UNIT_ERRORS)).not.toContain('UNIT_NOT_FOUND');
    expect(Object.keys(CHANGE_UNIT_ERRORS)).not.toContain('DIFFERENT_PROPERTY');
  });
});
