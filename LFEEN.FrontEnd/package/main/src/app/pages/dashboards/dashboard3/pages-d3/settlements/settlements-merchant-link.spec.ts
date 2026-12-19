import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';

import { SettlementDetailDialogComponent, SettlementDetailDialogData } from './components/settlement-detail-dialog/settlement-detail-dialog.component';
import { PaymentChargebacksComponent } from './payment-chargebacks/payment-chargebacks.component';
import { PaymentChargeback } from './interfaces/payment-chargeback.model';
import { SettlementsService } from './services/settlements.service';
import { PaymentChargebacksService } from './services/payment-chargebacks.service';
import { LoginService } from '../../services/login/login.service';

/**
 * BUG-4386: links to the merchant's page (account-management/review, guarded by
 * pageAccessGuard('accounts')) show only to admins that guard lets in.
 */
const SETTLEMENTS_ONLY = ['Settlements.View', 'Settlements.Execute'];
const WITH_ACCOUNTS = [...SETTLEMENTS_ONLY, 'Accounts.View'];

const loginStub = (permissions: string[], sidebar: { key: string }[] = []) =>
  ({ provide: LoginService, useValue: { permissions: signal(permissions), sidebar: signal(sidebar) } });

const DIALOG_DATA = {
  id: 'p1', accountId: 'a1', netAmount: 500, needsRecalculation: false, canExecute: true, canRecalculate: false,
  canHold: false, canReleaseHold: false, accountName: 'خالد', hostName: 'مضيف', phone: '0500000000',
  amountFormatted: '500.00', currencyIconSrc: '', isTextCurrency: false, bankAccountHolder: 'x', bankName: 'x',
  bankAccountNumber: 'x', iban: 'SA0000000000000000000000', confirmedIban: 'SA0000000000000000000000', hasIban: true,
  swiftCode: 'x', bankVerified: true, payoutReference: 'PAY-1', requestDateLabel: '-', periodLabel: '-',
  grossFormatted: '-', feeFormatted: '-', entries: [], statusKey: null, statusLabel: 'Pending', statusClass: '',
  isExecuted: false, isPartial: false, transferredFormatted: '-', remainingFormatted: '-', partialReason: '',
  bankTransferReference: '', processedAtLabel: '-', processedBy: '-', receiptUrl: null, rejectionReason: null,
  isRemainder: false, originatingReference: '', remainder: null,
  accountPayoutsOnHold: true,
} as SettlementDetailDialogData;

describe('Settlement detail dialog — "Open the merchant\'s page" follows Accounts access (BUG-4386)', () => {
  let fixture: ComponentFixture<SettlementDetailDialogComponent>;

  function setup(permissions: string[], sidebar: { key: string }[] = []) {
    TestBed.configureTestingModule({
      imports: [SettlementDetailDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({}, { ignoreWarnings: true })],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        { provide: SettlementsService, useValue: { getRecalculation: () => NEVER } },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), updateSize: () => {}, backdropClick: () => NEVER, keydownEvents: () => NEVER, disableClose: false } },
        { provide: MAT_DIALOG_DATA, useValue: DIALOG_DATA },
        loginStub(permissions, sidebar),
      ],
    });
    fixture = TestBed.createComponent(SettlementDetailDialogComponent);
    fixture.detectChanges();
  }

  const alertText = () => (fixture.nativeElement.querySelector('.payout-block-alert') as HTMLElement | null)?.textContent ?? '';
  const linkButton = () => fixture.nativeElement.querySelector('.payout-block-alert .block-action-btn');

  afterEach(() => fixture?.destroy());

  it('settlements-only admin: the held notice stays, without the link, and says who can release', () => {
    setup(SETTLEMENTS_ONLY);
    expect(fixture.componentInstance.canOpenMerchant).toBeFalse();
    expect(alertText()).toContain('d3.settlements.sanctionHold.detailNoAccess');
    expect(linkButton()).toBeNull();
  });

  it('with Accounts.View: notice and link unchanged', () => {
    setup(WITH_ACCOUNTS);
    expect(alertText()).toContain('d3.settlements.sanctionHold.detail');
    expect(alertText()).not.toContain('detailNoAccess');
    expect(linkButton()).not.toBeNull();
  });

  it('"accounts" in the sidebar payload is enough, like the route guard', () => {
    setup(SETTLEMENTS_ONLY, [{ key: 'accounts' }]);
    expect(linkButton()).not.toBeNull();
  });

  it('a refused execute (409 sanctionHold) never points a settlements-only admin to the merchant\'s page', () => {
    setup(SETTLEMENTS_ONLY);
    const comp = fixture.componentInstance;
    comp.block = { kind: 'sanctionHold', message: 'server text: release from the merchant page' };
    expect(comp.blockMessage).toBe('d3.settlements.errors.block.sanctionHoldNoAccess');

    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    comp.openMerchantSanctions();
    expect(nav).not.toHaveBeenCalled();
  });

  it('with Accounts.View the server\'s 409 text and the navigation stay as before', () => {
    setup(WITH_ACCOUNTS);
    const comp = fixture.componentInstance;
    comp.block = { kind: 'sanctionHold', message: 'server text' };
    expect(comp.blockMessage).toBe('server text');

    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    comp.openMerchantSanctions();
    expect(nav).toHaveBeenCalledWith(['/', jasmine.any(String), 'd3', 'account-management', 'review', 'a1'], { queryParams: { tab: 'sanctions' } });
  });
});

describe('Bank chargebacks — merchant name links follow Accounts access (BUG-4386)', () => {
  const ITEM = {
    id: 'cb1', accountId: 'a1', merchantName: 'Mock Success Name', bookingId: null, bookingNumber: 'B-1',
    bookingPaymentId: null, paymentNumber: null, paymentMethod: null, paymentAmount: null, amount: 100,
    currencyCode: 'SAR', reference: 'R-1', reason: null, disputedAtUtc: null, status: 'Open',
    recordedAtUtc: '2026-12-01T10:00:00Z', recordedByAdminName: null, resolvedAtUtc: null, resolvedByAdminName: null,
    resolutionNote: null, settlementState: null, deductedInPayoutId: null, deductedFromPaymentLine: false, returnedInPayoutId: null,
  } as unknown as PaymentChargeback;

  let fixture: ComponentFixture<PaymentChargebacksComponent>;

  function setup(permissions: string[]) {
    TestBed.configureTestingModule({
      imports: [PaymentChargebacksComponent, TranslateModule.forRoot(), TablerIconsModule.pick({}, { ignoreWarnings: true })],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        {
          provide: PaymentChargebacksService,
          useValue: { list: () => of({ items: [ITEM], pageNumber: 1, pageSize: 20, totalCount: 1, openCount: 1, openAmount: 100 }) },
        },
        loginStub(permissions),
      ],
    });
    fixture = TestBed.createComponent(PaymentChargebacksComponent);
    fixture.detectChanges();
    fixture.detectChanges();
  }

  const row = () => fixture.nativeElement.querySelector('.cb-row .cb-who__text') as HTMLElement | null;

  afterEach(() => fixture?.destroy());

  it('settlements-only admin: the merchant name is plain text and never navigates', () => {
    setup(SETTLEMENTS_ONLY);
    expect(row()?.textContent).toContain('Mock Success Name');
    expect(row()?.querySelector('.cb-link')).toBeNull();

    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.componentInstance.openMerchant(ITEM, new Event('click'));
    expect(nav).not.toHaveBeenCalled();
  });

  it('with Accounts.View: the merchant name stays a link to the merchant\'s page', () => {
    setup(WITH_ACCOUNTS);
    expect(row()?.querySelector('.cb-link')).not.toBeNull();

    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.componentInstance.openMerchant(ITEM, new Event('click'));
    expect(nav).toHaveBeenCalledWith([jasmine.any(String), 'd3', 'account-management', 'review', 'a1']);
  });

  it('the booking line and the plain merchant name carry the full value as a title (BUG-4455)', () => {
    setup(SETTLEMENTS_ONLY);
    expect(row()?.querySelector('.cb-booking')?.getAttribute('title')).toBe('B-1');
    expect(row()?.querySelector('.cb-strong')?.getAttribute('title')).toBe('Mock Success Name');
  });
});
