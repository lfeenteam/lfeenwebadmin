import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, Observable, of, throwError } from 'rxjs';

import {
  SettlementDetailDialogComponent, SettlementDetailDialogData, SettlementDetailDialogEntry,
} from './components/settlement-detail-dialog/settlement-detail-dialog.component';
import { MerchantDebtsComponent } from './merchant-debts/merchant-debts.component';
import { MerchantDebt } from './interfaces/settlement.model';
import { groupBookingNumbersOf } from './interfaces/booking-group.util';
import { SettlementsService } from './services/settlements.service';
import { LoginService } from '../../services/login/login.service';
import { AdminSearchService } from '../../services/admin-search.service';
import { AdminSearchResult } from '../../interfaces/admin-search.model';

/**
 * BUG-4114: a booking-extension payment is tagged "Extension" (its number is already the original
 * booking's), and a group payment lists every booking of the group under its number, each one a
 * new-tab link to that booking's details (resolved through GET admin/search). Ordinary lines and
 * payouts stay exactly as before — no tag, no group line, no extra request.
 */
const SETTLEMENTS_ONLY = ['Settlements.View', 'Settlements.Execute'];
const WITH_BOOKINGS = [...SETTLEMENTS_ONLY, 'Bookings.View'];

/** The test-server examples on the task: E4D16FBB (extension) and C4234AC7 (group). */
const EXT_NO = '261126141023901';
const GROUP = ['261210061442951', '261210061445673'];
const IDS: Record<string, string> = {
  [GROUP[0]]: 'b0000000-0000-0000-0000-000000000001',
  [GROUP[1]]: 'b0000000-0000-0000-0000-000000000002',
};

const ordinary: SettlementDetailDialogEntry = { bookingNumber: '261126140000001', gross: '1,000.00', fee: '71.40', net: '928.60', isRefundAfterSettlement: false };
const extension: SettlementDetailDialogEntry = { ...ordinary, bookingNumber: EXT_NO, isExtension: true, groupBookingNumbers: null };
const group: SettlementDetailDialogEntry = { ...ordinary, bookingNumber: GROUP[0], gross: '1,900.00', isExtension: false, groupBookingNumbers: GROUP };

const dialogData = (entries: SettlementDetailDialogEntry[]) => ({
  id: 'p1', accountId: 'a1', netAmount: 500, needsRecalculation: false, canExecute: false, canRecalculate: false,
  canHold: false, canReleaseHold: false, accountName: 'Mock Success Name', hostName: '-', phone: '-',
  amountFormatted: '500.00', currencyIconSrc: '', isTextCurrency: false, bankAccountHolder: 'x', bankName: 'x',
  bankAccountNumber: 'x', iban: 'SA0000000000000000000000', confirmedIban: 'SA0000000000000000000000', hasIban: true,
  swiftCode: 'x', bankVerified: true, payoutReference: 'PAY-20261203-E4D16FBB', requestDateLabel: '-', periodLabel: '-',
  grossFormatted: '-', feeFormatted: '-', entries, statusKey: null, statusLabel: 'Pending', statusClass: '',
  isExecuted: false, isPartial: false, transferredFormatted: '-', remainingFormatted: '-', partialReason: '',
  bankTransferReference: '', processedAtLabel: '-', processedBy: '-', receiptUrl: null, rejectionReason: null,
  isRemainder: false, originatingReference: '', remainder: null,
} as SettlementDetailDialogData);

/** admin/search stub: each known number answers with its booking; anything else with none. */
const searchFound = (q: string): Observable<AdminSearchResult> =>
  of({ bookings: { total: IDS[q] ? 1 : 0, items: IDS[q] ? [{ title: q, ids: { bookingId: IDS[q], bookingNumber: q } }] : [] } });

describe('groupBookingNumbersOf (BUG-4114)', () => {
  it('keeps two or more numbers, trimmed and without repeats', () => {
    expect(groupBookingNumbersOf([' 1 ', '2', '1', ''])).toEqual(['1', '2']);
  });

  it('null / not an array / one number = an ordinary line', () => {
    expect(groupBookingNumbersOf(null)).toBeNull();
    expect(groupBookingNumbersOf(undefined)).toBeNull();
    expect(groupBookingNumbersOf('261210061442951')).toBeNull();
    expect(groupBookingNumbersOf(['261210061442951'])).toBeNull();
    expect(groupBookingNumbersOf(['261210061442951', '261210061442951'])).toBeNull();
  });
});

describe('Settlement details — extension tag and group payment (BUG-4114)', () => {
  let fixture: ComponentFixture<SettlementDetailDialogComponent>;
  let search: jasmine.Spy;

  function setup(entries: SettlementDetailDialogEntry[], permissions = WITH_BOOKINGS, answer = searchFound) {
    search = jasmine.createSpy('search').and.callFake(answer);
    TestBed.configureTestingModule({
      imports: [SettlementDetailDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({}, { ignoreWarnings: true })],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        { provide: SettlementsService, useValue: { getRecalculation: () => NEVER } },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), updateSize: () => {}, backdropClick: () => NEVER, keydownEvents: () => NEVER, disableClose: false } },
        { provide: MAT_DIALOG_DATA, useValue: dialogData(entries) },
        { provide: LoginService, useValue: { permissions: signal(permissions), sidebar: signal([]) } },
        { provide: AdminSearchService, useValue: { search } },
      ],
    });
    fixture = TestBed.createComponent(SettlementDetailDialogComponent);
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const rows = () => Array.from(el().querySelectorAll<HTMLElement>('.sd-entry:not(.sd-entry--head)'));

  afterEach(() => fixture?.destroy());

  it('an extension line carries the "Extension" tag next to the original booking number', () => {
    setup([ordinary, extension]);
    const [first, second] = rows();
    expect(second.querySelector('.sd-entry__no bdi')?.textContent).toContain(EXT_NO);
    expect(second.querySelector('.sd-tag--ext')?.textContent).toContain('d3.settlements.detail.extensionTag');
    expect(first.querySelector('.sd-tag--ext')).toBeNull();
  });

  it('an ordinary payout: no tag, no group line, and no search request', () => {
    setup([ordinary]);
    expect(el().querySelector('.sd-tag--ext')).toBeNull();
    expect(el().querySelector('.sd-group')).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  it('the refund-after-settlement tag stays as it was', () => {
    setup([{ ...ordinary, isRefundAfterSettlement: true }]);
    expect(rows()[0].classList).toContain('is-refund');
    expect(rows()[0].querySelector('.sd-tag:not(.sd-tag--ext)')?.textContent).toContain('d3.settlements.recalc.kind.refundAfterSettlement');
  });

  it('a group payment lists every booking, each a new-tab link to its own booking', () => {
    setup([group]);
    const box = rows()[0].querySelector('.sd-group')!;
    expect(box.textContent).toContain('d3.settlements.detail.groupPayment');
    const links = Array.from(box.querySelectorAll<HTMLAnchorElement>('.sd-group__link'));
    expect(links.map(a => a.textContent?.trim())).toEqual(GROUP);
    expect(links[0].getAttribute('href')).toContain(`bookings?booking=${IDS[GROUP[0]]}`);
    expect(links[1].getAttribute('href')).toContain(`bookings?booking=${IDS[GROUP[1]]}`);
    expect(links.every(a => a.target === '_blank' && a.rel === 'noopener')).toBeTrue();
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenCalledWith(GROUP[0], 5, ['bookings']);
  });

  it('without bookings access: the numbers as plain text, and no search request', () => {
    setup([group], SETTLEMENTS_ONLY);
    const box = rows()[0].querySelector('.sd-group')!;
    expect(box.querySelector('.sd-group__link')).toBeNull();
    expect(Array.from(box.querySelectorAll('.sd-group__no')).map(n => n.textContent?.trim())).toEqual(GROUP);
    expect(search).not.toHaveBeenCalled();
  });

  it('a number the search doesn\'t find stays plain text; the others are still links', () => {
    setup([{ ...group, groupBookingNumbers: [GROUP[0], '999999999999999'] }]);
    const box = rows()[0].querySelector('.sd-group')!;
    expect(box.querySelectorAll('.sd-group__link').length).toBe(1);
    expect(box.querySelector('.sd-group__no')?.textContent).toContain('999999999999999');
  });

  it('a failed search leaves the numbers as plain text, never a broken link', () => {
    setup([group], WITH_BOOKINGS, () => throwError(() => new Error('500')));
    const box = rows()[0].querySelector('.sd-group')!;
    expect(box.querySelector('.sd-group__link')).toBeNull();
    expect(box.querySelectorAll('.sd-group__no').length).toBe(2);
  });
});

describe('Merchant debts — extension tag and group payment (BUG-4114)', () => {
  let fixture: ComponentFixture<MerchantDebtsComponent>;
  let search: jasmine.Spy;

  const debt = (lines: MerchantDebt['lines']): MerchantDebt => ({
    accountId: 'a1', merchantName: 'Mock Success Name', outstandingClawbackNet: 100, unsettledDuesNet: 0, balance: -100,
    sinceUtc: '2026-12-01T10:00:00Z', isClaim: true, currencyCode: 'SAR', lines,
  });

  function setup(lines: MerchantDebt['lines'], permissions = WITH_BOOKINGS) {
    search = jasmine.createSpy('search').and.callFake(searchFound);
    TestBed.configureTestingModule({
      imports: [MerchantDebtsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({}, { ignoreWarnings: true })],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: SettlementsService, useValue: { debts: () => of([debt(lines)]) } },
        { provide: LoginService, useValue: { permissions: signal(permissions), sidebar: signal([]) } },
        { provide: AdminSearchService, useValue: { search } },
      ],
    });
    fixture = TestBed.createComponent(MerchantDebtsComponent);
    fixture.detectChanges();
    fixture.componentInstance.expanded.add('a1');
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const line = { grossAmount: 1000, feeAmount: 71.4, netAmount: -928.6, refundedAtUtc: '2026-12-02T10:00:00Z' };

  afterEach(() => fixture?.destroy());

  it('extension line: the tag beside the booking number; an ordinary line has none', () => {
    setup([{ ...line, bookingNumber: EXT_NO, isExtension: true }, { ...line, bookingNumber: '261126140000001' }]);
    const tags = el().querySelectorAll('.line-kind--ext');
    expect(tags.length).toBe(1);
    expect(tags[0].textContent).toContain('d3.settlements.detail.extensionTag');
    expect(search).not.toHaveBeenCalled();
  });

  it('group line: every booking linked to its own details', () => {
    setup([{ ...line, bookingNumber: GROUP[0], groupBookingNumbers: GROUP }]);
    const links = Array.from(el().querySelectorAll<HTMLAnchorElement>('.line-group__link'));
    expect(links.map(a => a.textContent?.trim())).toEqual(GROUP);
    expect(links[1].getAttribute('href')).toContain(`bookings?booking=${IDS[GROUP[1]]}`);
  });

  it('without bookings access: the group numbers as plain text', () => {
    setup([{ ...line, bookingNumber: GROUP[0], groupBookingNumbers: GROUP }], SETTLEMENTS_ONLY);
    expect(el().querySelector('.line-group__link')).toBeNull();
    expect(el().querySelectorAll('.line-group__no').length).toBe(2);
  });
});
