import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgZone, provideZoneChangeDetection } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import {
  IconAlertCircle, IconAlertTriangle, IconBell, IconCalendar, IconCash, IconCheck, IconCircleCheck, IconClock,
  IconCreditCard, IconCreditCardRefund, IconExternalLink, IconFileDescription, IconGavel, IconLoader2, IconPlus, IconX
} from 'angular-tabler-icons/icons';
import { NEVER, Subject } from 'rxjs';

import { ChargebackDialogComponent, ChargebackDialogData } from './chargeback-dialog.component';
import { PaymentChargebacksService } from '../../services/payment-chargebacks.service';
import { PaymentChargeback } from '../../interfaces/payment-chargeback.model';

/** Real timers on purpose: the bug was a race between a timer and the app's coalesced render. */
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const OPEN_CHARGEBACK = {
  id: 'cb1', accountId: 'a1', merchantName: 'شقق الواحة (حساب تجريبي)', bookingId: 'b1', bookingNumber: '1001',
  bookingPaymentId: 'p1', paymentNumber: 'PAY-77311', paymentMethod: 'Card', paymentAmount: 500, amount: 100,
  currencyCode: 'SAR', reference: 'CB-REF-X', reason: null, disputedAtUtc: null, status: 'Open',
  recordedAtUtc: '2026-12-01T10:00:00Z', recordedByAdminName: 'Admin', resolvedAtUtc: null, resolvedByAdminName: null,
  resolutionNote: null, settlementState: null, deductedInPayoutId: null, deductedFromPaymentLine: false, returnedInPayoutId: null
} as unknown as PaymentChargeback;

/** A refusal shaped like the core's: `{ errorCode }` in the body. */
const refusal = (status: number, errorCode?: string) =>
  new HttpErrorResponse({ status, error: errorCode ? { errorCode } : null });

describe('ChargebackDialogComponent focus after a server error (BUG-3640)', () => {
  let fixture: ComponentFixture<ChargebackDialogComponent>;
  let response: Subject<PaymentChargeback>;
  let create: jasmine.Spy;
  let resolve: jasmine.Spy;
  let zone: NgZone;

  async function setup(data: ChargebackDialogData = { mode: 'create', canExecute: true }) {
    response = new Subject();
    create = jasmine.createSpy('create').and.callFake(() => response);
    resolve = jasmine.createSpy('resolve').and.callFake(() => response);
    TestBed.configureTestingModule({
      imports: [
        ChargebackDialogComponent,
        TranslateModule.forRoot(),
        TablerIconsModule.pick({
          IconAlertCircle, IconAlertTriangle, IconBell, IconCalendar, IconCash, IconCheck, IconCircleCheck, IconClock,
          IconCreditCard, IconCreditCardRefund, IconExternalLink, IconFileDescription, IconGavel, IconLoader2, IconPlus, IconX
        }),
      ],
      providers: [
        // Same as app.config: the app's own render can wait past a zero-delay timer.
        provideZoneChangeDetection({ eventCoalescing: true }),
        provideNoopAnimations(),
        // The details refresh never answers here, so it can't re-render behind the test's back.
        { provide: PaymentChargebacksService, useValue: { create, resolve, get: () => NEVER } },
        {
          provide: MatDialogRef,
          useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER, disableClose: false }
        },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });
    fixture = TestBed.createComponent(ChargebackDialogComponent);
    zone = TestBed.inject(NgZone);
    // No auto change detection: after the answer nothing renders unless the dialog does it itself —
    // the worst case of the app's coalesced render (the one that dropped focus 2 times in 13).
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const q = <T extends Element = HTMLElement>(sel: string) => fixture.nativeElement.querySelector(sel) as T | null;
  const submitButton = () => q<HTMLButtonElement>('.cbd-form button[type="submit"]')!;

  function type(sel: string, text: string) {
    const el = q<HTMLInputElement>(sel)!;
    el.value = text;
    el.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  /** Press Enter on "Record chargeback" like a keyboard user, then answer inside the zone like HttpClient. */
  async function submitAndFail(err: HttpErrorResponse) {
    type('#cbd-payment', 'PAY-77311');
    type('#cbd-amount', '100');
    type('#cbd-ref', 'CB-REF-X');
    await fixture.whenStable();
    submitButton().focus();
    zone.run(() => submitButton().click());
    fixture.detectChanges();           // "processing": every control disabled, focus has fallen to <body>
    await fixture.whenStable();
    expect(submitButton().disabled).withContext('controls are locked while sending').toBeTrue();
    zone.run(() => response.error(err)); // …and nothing renders the answer for us
    await wait(30);
  }

  afterEach(() => fixture?.destroy());

  const FIELD_CASES: { name: string; err: HttpErrorResponse; input: string; errId: string }[] = [
    { name: '409 CHARGEBACK_DUPLICATE',            err: refusal(409, 'CHARGEBACK_DUPLICATE'),            input: '#cbd-ref',     errId: 'cbd-ref-err' },
    { name: '404 CHARGEBACK_PAYMENT_NOT_FOUND',    err: refusal(404, 'CHARGEBACK_PAYMENT_NOT_FOUND'),    input: '#cbd-payment', errId: 'cbd-payment-err' },
    { name: '400 CHARGEBACK_PAYMENT_NOT_ELIGIBLE', err: refusal(400, 'CHARGEBACK_PAYMENT_NOT_ELIGIBLE'), input: '#cbd-payment', errId: 'cbd-payment-err' },
    { name: '400 CHARGEBACK_AMOUNT_INVALID',       err: refusal(400, 'CHARGEBACK_AMOUNT_INVALID'),       input: '#cbd-amount',  errId: 'cbd-amount-err' },
  ];

  for (const c of FIELD_CASES) {
    it(`${c.name}: focus goes to the refused field, which points at its error`, async () => {
      await setup();
      await submitAndFail(c.err);
      const input = q<HTMLInputElement>(c.input)!;
      expect(input.disabled).toBeFalse();
      expect(document.activeElement).toBe(input);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')).toBe(c.errId);
      expect(document.getElementById(c.errId)).withContext('the described element exists').not.toBeNull();
    });
  }

  it('404 CHARGEBACK_PAYMENT_NOT_FOUND holds over repeated tries (was 2 misses in 13)', async () => {
    await setup();
    for (let i = 0; i < 15; i++) {
      type('#cbd-payment', `PAY-${i}`);   // editing clears the refusal so the form can be sent again
      response = new Subject();
      await submitAndFail(refusal(404, 'CHARGEBACK_PAYMENT_NOT_FOUND'));
      expect(document.activeElement).withContext(`try ${i + 1}`).toBe(q('#cbd-payment'));
    }
  });

  for (const status of [0, 500]) {
    it(`general error ${status}: focus returns to "Record chargeback" and stays in the dialog`, async () => {
      await setup();
      await submitAndFail(refusal(status));
      expect(submitButton().disabled).toBeFalse();
      expect(document.activeElement).toBe(submitButton());
      expect(q('.cbd-alert[role=alert]')).not.toBeNull();
    });
  }

  it('the payment hint is described while there is no error, and editing a refused field clears its error', async () => {
    await setup();
    const payment = q<HTMLInputElement>('#cbd-payment')!;
    expect(payment.getAttribute('aria-describedby')).toBe('cbd-payment-hint');
    expect(document.getElementById('cbd-payment-hint')).not.toBeNull();
    expect(q('#cbd-ref')!.hasAttribute('aria-describedby')).toBeFalse();

    await submitAndFail(refusal(409, 'CHARGEBACK_DUPLICATE'));
    type('#cbd-ref', 'CB-REF-Y');
    expect(q('#cbd-ref')!.hasAttribute('aria-describedby')).toBeFalse();
    expect(q('#cbd-ref-err')).toBeNull();
  });

  it('resolve: after a server error focus returns to the confirm button', async () => {
    await setup({ mode: 'details', chargeback: OPEN_CHARGEBACK, canExecute: true, startResolve: true });
    zone.run(() => q<HTMLInputElement>('input[value="Lost"]')!.click());
    fixture.detectChanges();
    await fixture.whenStable();
    const confirm = () => q<HTMLButtonElement>('.cbd-foot .cbd-btn--grow')!;
    expect(confirm().disabled).toBeFalse();

    confirm().focus();
    zone.run(() => confirm().click());
    fixture.detectChanges();
    await fixture.whenStable();
    expect(resolve).toHaveBeenCalledTimes(1);
    zone.run(() => response.error(refusal(500)));
    await wait(30);

    expect(confirm().disabled).toBeFalse();
    expect(document.activeElement).toBe(confirm());
  });

  it('torn down before the answer arrives: throws nothing and focuses nothing', async () => {
    await setup();
    type('#cbd-payment', 'PAY-1');
    type('#cbd-amount', '100');
    type('#cbd-ref', 'CB-1');
    zone.run(() => submitButton().click());
    fixture.destroy();
    expect(() => zone.run(() => response.error(refusal(409, 'CHARGEBACK_DUPLICATE')))).not.toThrow();
    await wait(30);
    expect(document.activeElement).toBe(document.body);
  });

  describe('Arabic-keyboard amounts (BUG-4032)', () => {
    const sendWithAmount = async (amount: string) => {
      await setup();
      type('#cbd-payment', 'PAY-1');
      type('#cbd-amount', amount);
      type('#cbd-ref', 'CB-1');
      zone.run(() => submitButton().click());
    };

    const ACCEPTED: [string, number][] = [
      ['١٥٠٫٥', 150.5], ['١٥٠', 150], ['۱۵۰٫۷۵', 150.75], ['١٥٠.٥', 150.5], ['150,5', 150.5], ['150.5', 150.5], [' ١٠٠ ', 100],
    ];
    for (const [typed, sent] of ACCEPTED) {
      it(`«${typed}» is accepted and sent as ${sent}`, async () => {
        await sendWithAmount(typed);
        expect(create).toHaveBeenCalledTimes(1);
        expect(create.calls.mostRecent().args[0].amount).toBe(sent);
        expect(q('#cbd-amount-err')).toBeNull();
      });
    }

    for (const typed of ['٠', '-١٥٠', '١٥٠٫٥٥٥', '١٥٠٫٥٫٥', 'abc']) {
      it(`«${typed}» is still refused locally and nothing is sent`, async () => {
        await sendWithAmount(typed);
        fixture.detectChanges();
        expect(create).not.toHaveBeenCalled();
        expect(q('#cbd-amount-err')).not.toBeNull();
      });
    }
  });

  it('a double press still sends one request', async () => {
    await setup();
    type('#cbd-payment', 'PAY-1');
    type('#cbd-amount', '100');
    type('#cbd-ref', 'CB-1');
    zone.run(() => { submitButton().click(); submitButton().click(); });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
