import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgZone, provideZoneChangeDetection, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, Subject, of } from 'rxjs';

import { SettlementDetailDialogComponent, SettlementDetailDialogData } from './settlement-detail-dialog.component';
import { RecalculationDialogComponent, RecalculationDialogData } from '../recalculation-dialog/recalculation-dialog.component';
import { SettlementsService } from '../../services/settlements.service';
import { PayoutRecalculation, SettlementActionResult } from '../../interfaces/settlement.model';
import { LoginService } from '../../../../services/login/login.service';

/** Real timers on purpose: the bug was a race between a timer and the app's coalesced render. */
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const DATA = {
  id: 'p1', accountId: 'a1', netAmount: 500, needsRecalculation: false, canExecute: true, canRecalculate: false,
  canHold: false, canReleaseHold: false, accountName: 'شقق الواحة', hostName: 'مضيف', phone: '0500000000',
  amountFormatted: '500.00', currencyIconSrc: '', isTextCurrency: false, bankAccountHolder: 'x', bankName: 'x',
  bankAccountNumber: 'x', iban: 'SA0000000000000000000000', confirmedIban: 'SA0000000000000000000000', hasIban: true,
  swiftCode: 'x', bankVerified: true, payoutReference: 'PAY-20261210-C4234AC7', requestDateLabel: '-', periodLabel: '-',
  grossFormatted: '-', feeFormatted: '-', entries: [], statusKey: null, statusLabel: 'Pending', statusClass: '',
  isExecuted: false, isPartial: false, transferredFormatted: '-', remainingFormatted: '-', partialReason: '',
  bankTransferReference: '', processedAtLabel: '-', processedBy: '-', receiptUrl: null, rejectionReason: null,
  isRemainder: false, originatingReference: '', remainder: null,
} as SettlementDetailDialogData;

const ACTION_RESULT = {
  bankTransferReference: 'TRX-1', transferredAmount: null, completedAtUtc: '2026-12-15T10:00:00Z', lastActionAtUtc: '2026-12-15T10:00:00Z',
} as unknown as SettlementActionResult;

const dialogRefStub = () =>
  ({ close: jasmine.createSpy('close'), updateSize: () => {}, backdropClick: () => NEVER, keydownEvents: () => NEVER, disableClose: false });

describe('SettlementDetailDialogComponent focus on step change (BUG-3881)', () => {
  let fixture: ComponentFixture<SettlementDetailDialogComponent>;
  let response: Subject<SettlementActionResult>;
  let zone: NgZone;

  async function setup() {
    response = new Subject();
    TestBed.configureTestingModule({
      imports: [SettlementDetailDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({}, { ignoreWarnings: true })],
      providers: [
        // Same as app.config: the app's own render can wait past a zero-delay timer.
        provideZoneChangeDetection({ eventCoalescing: true }),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        {
          provide: SettlementsService,
          useValue: { fail: () => response, execute: () => response, uploadReceipt: () => of(null), getRecalculation: () => NEVER },
        },
        { provide: MatDialogRef, useValue: dialogRefStub() },
        { provide: MAT_DIALOG_DATA, useValue: DATA },
        { provide: LoginService, useValue: { permissions: signal(['Settlements.View', 'Settlements.Execute']), sidebar: signal([]) } },
      ],
    });
    fixture = TestBed.createComponent(SettlementDetailDialogComponent);
    zone = TestBed.inject(NgZone);
    // No auto change detection: after the answer nothing renders unless the dialog does it itself —
    // the worst case of the app's coalesced render (the one that left focus on <body>).
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const q = <T extends Element = HTMLElement>(sel: string) => fixture.nativeElement.querySelector(sel) as T | null;
  const press = async (el: HTMLElement) => {
    el.focus();
    zone.run(() => el.click());
    await wait(30);
  };

  afterEach(() => fixture?.destroy());

  it('"Accept and transfer": focus lands on the step title (tabindex=-1)', async () => {
    await setup();
    await press(q('.btn-accept')!);
    const title = q('#settlement-detail-title')!;
    expect(document.activeElement).toBe(title);
    expect(title.getAttribute('tabindex')).toBe('-1');
  });

  it('"Reject": focus lands on the reason, which is described by the step title', async () => {
    await setup();
    await press(q('.btn-reject')!);
    const reason = q<HTMLTextAreaElement>('#settlement-reject-reason')!;
    expect(document.activeElement).toBe(reason);
    expect(reason.getAttribute('aria-describedby')).toBe('settlement-detail-title');
  });

  /** Fill the reject reason, press "Confirm rejection", answer inside the zone like HttpClient — nothing renders it for us. */
  async function confirmRejectAndAnswer() {
    await press(q('.btn-reject')!);
    const reason = q<HTMLTextAreaElement>('#settlement-reject-reason')!;
    reason.value = 'سبب الرفض';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const confirm = q<HTMLButtonElement>('.btn-danger')!;
    expect(confirm.disabled).withContext('confirm is enabled with a reason').toBeFalse();
    await press(confirm);
    zone.run(() => { response.next(ACTION_RESULT); response.complete(); });
    await wait(30);
  }

  it('reject success: focus lands on "Close window", described by the title and message', async () => {
    await setup();
    await confirmRejectAndAnswer();
    const btn = q<HTMLButtonElement>('.btn-close-window')!;
    expect(btn).withContext('the reject-success view is rendered').not.toBeNull();
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute('aria-describedby')).toBe('settlement-detail-title settlement-success-message');
    expect(document.getElementById('settlement-success-message')).not.toBeNull();
  });

  it('reject success holds over repeated tries (re-test: 4 of 6 / 6 of 9 misses)', async () => {
    for (let i = 0; i < 10; i++) {
      TestBed.resetTestingModule();
      await setup();
      await confirmRejectAndAnswer();
      expect(document.activeElement).withContext(`try ${i + 1}`).toBe(q('.btn-close-window'));
      fixture.destroy();
    }
  });

  it('execute success: focus lands on "Close window"', async () => {
    await setup();
    await press(q('.btn-accept')!);
    const comp = fixture.componentInstance;
    comp.trxId = 'TRX-1';
    comp.receiptFile = new File(['x'], 'r.pdf', { type: 'application/pdf' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const confirm = q<HTMLButtonElement>('.detail-actions .btn-accept')!;
    expect(confirm.disabled).withContext('confirm is enabled').toBeFalse();
    await press(confirm);
    zone.run(() => { response.next(ACTION_RESULT); response.complete(); });
    await wait(30);
    const btn = q<HTMLButtonElement>('.btn-close-window')!;
    expect(btn).withContext('the success view is rendered').not.toBeNull();
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute('aria-describedby')).toBe('settlement-detail-title settlement-success-message');
  });

  it('torn down before the answer arrives: throws nothing and focuses nothing', async () => {
    await setup();
    await press(q('.btn-reject')!);
    fixture.componentInstance.rejectReason = 'x';
    fixture.detectChanges();
    zone.run(() => fixture.componentInstance.confirmReject());
    fixture.destroy();
    expect(() => zone.run(() => { response.next(ACTION_RESULT); response.complete(); })).not.toThrow();
    await wait(30);
    // A destroyed view is never rendered or focused into (detectChanges on it would throw).
    expect(q('.btn-close-window')).toBeNull();
    expect(document.activeElement?.classList.contains('btn-close-window')).toBeFalse();
  });
});

describe('RecalculationDialogComponent focus after apply (BUG-3881)', () => {
  let fixture: ComponentFixture<RecalculationDialogComponent>;
  let response: Subject<PayoutRecalculation>;
  let zone: NgZone;

  const PREVIEW: PayoutRecalculation = {
    payoutReference: 'PAY-1', status: 'Pending' as PayoutRecalculation['status'],
    oldGross: 500, oldFee: 50, oldNet: 450, newGross: 400, newFee: 40, newNet: 360,
    adjustments: [], blockers: [], blockerDetails: null, applied: false, hasChanges: true,
  };

  async function setup() {
    response = new Subject();
    TestBed.configureTestingModule({
      imports: [RecalculationDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({}, { ignoreWarnings: true })],
      providers: [
        provideZoneChangeDetection({ eventCoalescing: true }),
        provideNoopAnimations(),
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        { provide: SettlementsService, useValue: { getRecalculation: () => of(PREVIEW), recalculate: () => response } },
        { provide: MatDialogRef, useValue: dialogRefStub() },
        { provide: MAT_DIALOG_DATA, useValue: { id: 'p1', payoutReference: 'PAY-1', accountName: 'x', currencyIconSrc: '', isTextCurrency: false } as RecalculationDialogData },
      ],
    });
    fixture = TestBed.createComponent(RecalculationDialogComponent);
    zone = TestBed.inject(NgZone);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const q = <T extends Element = HTMLElement>(sel: string) => fixture.nativeElement.querySelector(sel) as T | null;

  async function applyAndAnswer(answer: () => void) {
    const apply = q<HTMLButtonElement>('.recalc-actions .btn-primary')!;
    expect(apply.disabled).withContext('apply is enabled').toBeFalse();
    apply.focus();
    zone.run(() => apply.click());
    await wait(30);
    zone.run(answer);
    await wait(30);
  }

  afterEach(() => fixture?.destroy());

  it('200 applied=true: focus on "Close window", described by the saved message', async () => {
    await setup();
    await applyAndAnswer(() => { response.next({ ...PREVIEW, applied: true }); response.complete(); });
    const btn = q<HTMLButtonElement>('.recalc-actions .btn-primary')!;
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute('aria-describedby')).toBe('recalc-outcome-applied');
    expect(document.getElementById('recalc-outcome-applied')).not.toBeNull();
  });

  it('200 applied=false: focus on "Close window", described by "no changes"', async () => {
    await setup();
    await applyAndAnswer(() => { response.next({ ...PREVIEW, applied: false, hasChanges: false }); response.complete(); });
    const btn = q<HTMLButtonElement>('.recalc-actions .btn-primary')!;
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute('aria-describedby')).toBe('recalc-outcome-none');
    expect(document.getElementById('recalc-outcome-none')).not.toBeNull();
  });

  it('500: after the preview reloads, focus on the dialog title', async () => {
    await setup();
    await applyAndAnswer(() => response.error(new HttpErrorResponse({ status: 500 })));
    expect(document.activeElement).toBe(q('#recalculation-dialog-title'));
  });
});
