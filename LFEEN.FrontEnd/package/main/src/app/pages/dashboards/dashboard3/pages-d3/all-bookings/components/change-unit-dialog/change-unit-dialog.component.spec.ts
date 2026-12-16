import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { ChangeUnitDialogComponent, ChangeUnitDialogData, CHANGE_UNIT_ERRORS, CHANGE_UNIT_PAGE_SIZE } from './change-unit-dialog.component';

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
    service = jasmine.createSpyObj<BookingService>('BookingService', ['searchPublishedUnits', 'changeBookingUnit']);
    service.searchPublishedUnits.and.returnValue(of({
      items: [
        { id: 44, name: 'Current', propertyId: 7 },
        { id: 45, name: 'غرفه اميره - فندق تاليا', propertyId: 7 },
      ],
      totalCount: 2,
      page: 1,
      hasMore: false,
    }));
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

describe('ChangeUnitDialogComponent — unit picker pages and search (BUG-4205)', () => {
  const data: ChangeUnitDialogData = {
    bookingId: 'b-1',
    bookingNumber: '1',
    currentUnitId: 44,
    propertyId: 7,
  };
  type Unit = { id: number; name: string; propertyId: number };
  const unit = (id: number, propertyId = 7): Unit => ({ id, name: `وحدة ${id}`, propertyId });
  const page = (items: Unit[], p: number, hasMore: boolean) => ({ items, totalCount: 999, page: p, hasMore });

  let service: jasmine.SpyObj<BookingService>;
  let component: ChangeUnitDialogComponent;

  const create = () => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', ['close']) },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: BookingService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success']) },
      ],
    });
    component = TestBed.runInInjectionContext(() => new ChangeUnitDialogComponent());
    component.ngOnInit();
  };

  beforeEach(() => {
    service = jasmine.createSpyObj<BookingService>('BookingService', ['searchPublishedUnits', 'changeBookingUnit']);
  });

  it('asks for one page within the API cap, scoped to the booking property', () => {
    service.searchPublishedUnits.and.returnValue(of(page([unit(45)], 1, false)));
    create();
    expect(service.searchPublishedUnits).toHaveBeenCalledOnceWith({ propertyId: 7, search: '', page: 1, pageSize: CHANGE_UNIT_PAGE_SIZE });
    expect(CHANGE_UNIT_PAGE_SIZE).toBeLessThanOrEqual(100);
  });

  it('reaches units past the first page: load-more appends the next page', () => {
    service.searchPublishedUnits.and.callFake((q: any) =>
      of(q.page === 1 ? page([unit(200), unit(199)], 1, true) : page([unit(2), unit(1)], 2, false)));
    create();
    expect(component.unitsHasMore).toBeTrue();
    component.loadMoreUnits();
    expect(service.searchPublishedUnits.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ page: 2 }));
    expect(component.units.map(u => u.id)).toEqual([200, 199, 2, 1]);
    expect(component.unitsHasMore).toBeFalse();
    // Nothing left: no further request.
    component.loadMoreUnits();
    expect(service.searchPublishedUnits).toHaveBeenCalledTimes(2);
  });

  it('never offers the current unit or a unit of another property', () => {
    service.searchPublishedUnits.and.returnValue(of(page([unit(44), unit(45), unit(46, 8)], 1, false)));
    create();
    expect(component.units.map(u => u.id)).toEqual([45]);
  });

  it('searches on the server (Arabic digits as Latin) and restarts at page 1', fakeAsync(() => {
    service.searchPublishedUnits.and.callFake((q: any) =>
      of(q.search ? page([unit(3)], 1, false) : page([unit(200)], 1, true)));
    create();
    component.loadMoreUnits();
    component.unitSearchChanged(' ٣ ');
    tick(350);
    expect(service.searchPublishedUnits.calls.mostRecent().args[0])
      .toEqual({ propertyId: 7, search: '3', page: 1, pageSize: CHANGE_UNIT_PAGE_SIZE });
    expect(component.units.map(u => u.id)).toEqual([3]);
    expect(component.unitsHasMore).toBeFalse();
  }));

  it('keeps the picked unit (option and name) when a later search does not return it', fakeAsync(() => {
    service.searchPublishedUnits.and.callFake((q: any) =>
      of(q.search ? page([unit(3)], 1, false) : page([unit(45)], 1, false)));
    create();
    component.selectedUnitId = 45;
    component.onUnitChange();
    component.unitSearchChanged('3');
    tick(350);
    expect(component.unitOptions.map(u => u.id)).toEqual([45, 3]);
    expect(component.selectedUnitName).toBe('وحدة 45');
  }));

  it('a failed page shows retry inside the picker, and retry asks for the same page again', () => {
    let fail = true;
    service.searchPublishedUnits.and.callFake(() => (fail ? throwError(() => ({ status: 500 })) : of(page([unit(45)], 1, false))));
    create();
    expect(component.unitsFailed).toBeTrue();
    expect(component.loadingUnits).toBeFalse();
    fail = false;
    component.retryUnits();
    expect(component.unitsFailed).toBeFalse();
    expect(component.units.map(u => u.id)).toEqual([45]);
  });

  it('a booking without a property asks for no units', () => {
    service.searchPublishedUnits.and.returnValue(of(page([unit(45)], 1, false)));
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', ['close']) },
        { provide: MAT_DIALOG_DATA, useValue: { ...data, propertyId: null } },
        { provide: BookingService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success']) },
      ],
    });
    component = TestBed.runInInjectionContext(() => new ChangeUnitDialogComponent());
    component.ngOnInit();
    expect(component.missingProperty).toBeTrue();
    expect(service.searchPublishedUnits).not.toHaveBeenCalled();
  });
});
