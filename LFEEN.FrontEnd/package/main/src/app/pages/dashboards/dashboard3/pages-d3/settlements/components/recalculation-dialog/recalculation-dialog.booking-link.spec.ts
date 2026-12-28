import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';

import { RecalculationDialogComponent, RecalculationDialogData } from './recalculation-dialog.component';
import { PayoutRecalculation, RecalculationAdjustment } from '../../interfaces/settlement.model';
import { SettlementsService } from '../../services/settlements.service';
import { LoginService } from '../../../../services/login/login.service';

/**
 * TAS-3848: each adjustment card names its booking ("Booking number: …") and links to the
 * booking's details (bookings?booking=<id>, new tab) — only for admins the bookings guard lets in.
 */
const SETTLEMENTS_ONLY = ['Settlements.View', 'Settlements.Execute'];
const WITH_BOOKINGS = [...SETTLEMENTS_ONLY, 'Bookings.View'];

const DATA: RecalculationDialogData = {
  id: 'p1', payoutReference: 'PAY-20261210-08223C9F', accountName: 'Mock Success Name',
  currencyIconSrc: '', isTextCurrency: false,
};

const ADJ: RecalculationAdjustment = {
  kind: 'RefundAfterPayout', entryId: 'e1', bookingPaymentId: 'bp1',
  bookingId: 'b1fee7c4-0000-0000-0000-000000000001', bookingNumber: '261206121740595',
  oldGross: 1000, oldFee: 26, oldNet: 974, newGross: 0, newFee: 0, newNet: 0,
};

const preview = (adjustments: RecalculationAdjustment[]): PayoutRecalculation => ({
  payoutReference: DATA.payoutReference, status: 'PendingReview',
  oldGross: 9420, oldFee: 238.5, oldNet: 9181.5, newGross: 8420, newFee: 212.5, newNet: 8207.5,
  adjustments, blockers: [], blockerDetails: [], applied: false, hasChanges: true,
});

describe('Recalculation dialog — booking number and link on each adjustment (TAS-3848)', () => {
  let fixture: ComponentFixture<RecalculationDialogComponent>;

  function setup(adjustments: RecalculationAdjustment[], permissions: string[], sidebar: { key: string }[] = []) {
    TestBed.configureTestingModule({
      imports: [RecalculationDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({}, { ignoreWarnings: true })],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        { provide: SettlementsService, useValue: { getRecalculation: () => of(preview(adjustments)), recalculate: () => NEVER } },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER, disableClose: false } },
        { provide: MAT_DIALOG_DATA, useValue: DATA },
        { provide: LoginService, useValue: { permissions: signal(permissions), sidebar: signal(sidebar) } },
      ],
    });
    fixture = TestBed.createComponent(RecalculationDialogComponent);
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const link = () => el().querySelector<HTMLAnchorElement>('.adjustment-booking-link');

  afterEach(() => fixture?.destroy());

  it('with bookings access: the number sits under its label inside a new-tab link to bookings?booking=<id>', () => {
    setup([ADJ], WITH_BOOKINGS);
    expect(el().querySelector('.adjustment-booking-label')?.textContent).toContain('d3.settlements.recalc.bookingNumber');
    const a = link();
    expect(a).not.toBeNull();
    expect(a!.textContent).toContain('261206121740595');
    expect(a!.getAttribute('href')).toContain('/ar/d3/bookings?booking=b1fee7c4-0000-0000-0000-000000000001');
    expect(a!.target).toBe('_blank');
    expect(a!.rel).toContain('noopener');
  });

  it('"bookings" in the sidebar payload is enough, like the route guard', () => {
    setup([ADJ], SETTLEMENTS_ONLY, [{ key: 'bookings' }]);
    expect(link()).not.toBeNull();
  });

  it('without bookings access: the number and its label stay, as plain text — no link', () => {
    setup([ADJ], SETTLEMENTS_ONLY);
    expect(link()).toBeNull();
    expect(el().querySelector('.adjustment-booking-number')?.textContent).toContain('261206121740595');
    expect(el().querySelector('.adjustment-booking-label')).not.toBeNull();
  });

  it('older API (no bookingId): the number as plain text, never a link to an empty booking', () => {
    setup([{ ...ADJ, bookingId: undefined }], WITH_BOOKINGS);
    expect(link()).toBeNull();
    expect(el().querySelector('.adjustment-booking-number')?.textContent).toContain('261206121740595');
  });

  it('no booking number at all: the card shows no booking line (as before)', () => {
    setup([{ ...ADJ, bookingId: null, bookingNumber: null }], WITH_BOOKINGS);
    expect(el().querySelector('.adjustment-booking')).toBeNull();
    expect(el().querySelectorAll('.adjustment-item').length).toBe(1);
  });

  it('one link per adjustment, each to its own booking', () => {
    setup([ADJ, { ...ADJ, entryId: 'e2', bookingId: '0a282ca4-x', bookingNumber: '261116030644738' }], WITH_BOOKINGS);
    const hrefs = Array.from(el().querySelectorAll<HTMLAnchorElement>('.adjustment-booking-link')).map(a => a.getAttribute('href'));
    expect(hrefs.length).toBe(2);
    expect(hrefs[1]).toContain('booking=0a282ca4-x');
  });
});
