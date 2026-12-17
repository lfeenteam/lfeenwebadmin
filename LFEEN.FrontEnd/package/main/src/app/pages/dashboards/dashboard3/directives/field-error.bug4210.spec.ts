import { Component, NgZone, provideZoneChangeDetection, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import {
  IconAlertCircle, IconCheck, IconCreditCard, IconInfoCircle, IconReceiptOff, IconReceiptRefund, IconX,
} from 'angular-tabler-icons/icons';
import { NEVER, Subject } from 'rxjs';

import { FieldErrorDirective } from './field-error.directive';
import {
  RefundResolveDialogComponent, RefundResolveDialogData,
} from '../pages-d3/ban-refunds/refund-resolve-dialog/refund-resolve-dialog.component';
import { ListingBanService } from '../services/listing-ban.service';
import { ListingBanRefund } from '../interfaces/listing-ban.model';
import {
  CancellationResolveDialogComponent, CancellationResolveDialogData,
} from '../pages-d3/cancellation-refunds/cancellation-resolve-dialog/cancellation-resolve-dialog.component';
import { CancellationRefundsService } from '../pages-d3/cancellation-refunds/cancellation-refunds.service';
import { CancellationRefund } from '../pages-d3/cancellation-refunds/cancellation-refund.model';
import { EsimRefundDialogComponent, EsimRefundDialogData } from '../pages-d3/esim/esim-refund-dialog/esim-refund-dialog.component';
import { EsimService } from '../pages-d3/esim/services/esim.service';

/** Real timers on purpose: the render is coalesced like in the app. */
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * BUG-4210: the money dialogs showed their validation message visually only — the field had no
 * aria-invalid / aria-describedby, the message no id / role, and focus stayed put, so a screen
 * reader said nothing when «تأكيد» was refused.
 */
describe('BUG-4210 — validation messages tied to their field', () => {
  let zone: NgZone;
  let send: jasmine.Spy;

  function configure(providers: unknown[], data: unknown) {
    send = jasmine.createSpy('send').and.returnValue(new Subject());
    TestBed.configureTestingModule({
      imports: [
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAlertCircle, IconCheck, IconCreditCard, IconInfoCircle, IconReceiptOff, IconReceiptRefund, IconX }),
      ],
      providers: [
        provideZoneChangeDetection({ eventCoalescing: true }),
        provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        ...(providers as never[]),
      ],
    });
    zone = TestBed.inject(NgZone);
  }

  async function render<T>(type: Type<T>): Promise<ComponentFixture<T>> {
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  async function type(fixture: ComponentFixture<unknown>, selector: string, value: string) {
    const el = fixture.nativeElement.querySelector(selector) as HTMLInputElement;
    el.value = value;
    el.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
  }

  /** «تأكيد» pressed from the keyboard: focus on the button, then the click. */
  async function confirm(fixture: ComponentFixture<unknown>) {
    const btn = fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
    btn.focus();
    zone.run(() => btn.click());
    await wait(30);
  }

  /** What QA measured: aria-invalid, aria-describedby → a message with role=alert and that id. */
  function expectLinked(fixture: ComponentFixture<unknown>, fieldSelector: string, errorId: string) {
    const field = fixture.nativeElement.querySelector(fieldSelector) as HTMLElement;
    expect(field.getAttribute('aria-invalid')).withContext('aria-invalid').toBe('true');
    expect((field.getAttribute('aria-describedby') ?? '').split(' ')).withContext('aria-describedby').toContain(errorId);
    const msg = fixture.nativeElement.querySelector(`#${errorId}`) as HTMLElement;
    expect(msg).withContext('message rendered with the id').not.toBeNull();
    expect(msg.getAttribute('role')).withContext('message announced').toBe('alert');
    expect(document.activeElement).withContext('focus on the wrong field').toBe(field);
  }

  function expectClean(fixture: ComponentFixture<unknown>, fieldSelector: string) {
    const field = fixture.nativeElement.querySelector(fieldSelector) as HTMLElement;
    expect(field.hasAttribute('aria-invalid')).toBeFalse();
    expect(field.hasAttribute('aria-describedby')).toBeFalse();
  }

  describe('ban refund — «تأكيد المعالجة اليدوية» (the reported dialog)', () => {
    let fixture: ComponentFixture<RefundResolveDialogComponent>;
    const data: RefundResolveDialogData = {
      row: { id: 1, bookingNumber: '260924092016978', amount: 717.5 } as unknown as ListingBanRefund,
      currencyLabel: 'ر.س',
    };

    beforeEach(async () => {
      configure([{ provide: ListingBanService, useValue: { markRefundResolved: (...a: unknown[]) => send(...a) } }], data);
      fixture = await render(RefundResolveDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('nothing is marked before the first confirm', () => {
      expectClean(fixture, '#br-resolve-amount');
    });

    for (const [label, value] of [['above what is owed (800)', '800'], ['empty', ''], ['zero', '0']]) {
      it(`amount ${label}: field marked, linked to an announced message, and focused — nothing sent`, async () => {
        await type(fixture, '#br-resolve-amount', value);
        await confirm(fixture);
        expectLinked(fixture, '#br-resolve-amount', 'br-resolve-amount-err');
        expect(send).not.toHaveBeenCalled();
      });
    }

    it('fixing the amount clears the marks', async () => {
      await type(fixture, '#br-resolve-amount', '800');
      await confirm(fixture);
      await type(fixture, '#br-resolve-amount', '700');
      expectClean(fixture, '#br-resolve-amount');
      expect(fixture.nativeElement.querySelector('#br-resolve-amount-err')).toBeNull();
    });

    it('a valid amount is still sent as before', async () => {
      await confirm(fixture);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('settled without a refund: focus goes to the first wrong field (the reason), the note is linked too', async () => {
      const noRefund = fixture.nativeElement.querySelectorAll('.rr-mode')[1] as HTMLButtonElement;
      zone.run(() => noRefund.click());
      fixture.detectChanges();
      await fixture.whenStable();
      await confirm(fixture);
      expectLinked(fixture, '#br-resolve-reason', 'br-resolve-reason-err');
      const note = fixture.nativeElement.querySelector('#br-resolve-note') as HTMLElement;
      expect(note.getAttribute('aria-invalid')).toBe('true');
      expect(note.getAttribute('aria-describedby')).toBe('br-resolve-note-err');
    });
  });

  describe('cancellation refund — mark resolved', () => {
    let fixture: ComponentFixture<CancellationResolveDialogComponent>;
    const data: CancellationResolveDialogData = {
      row: { id: 1, bookingNumber: 'B-1', amount: 100 } as unknown as CancellationRefund,
      currencyLabel: 'SAR',
    };

    beforeEach(async () => {
      configure([{ provide: CancellationRefundsService, useValue: { markResolved: (...a: unknown[]) => send(...a) } }], data);
      fixture = await render(CancellationResolveDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('amount above what is owed: marked, linked, focused, not sent', async () => {
      await type(fixture, '#cr-resolve-amount', '150');
      await confirm(fixture);
      expectLinked(fixture, '#cr-resolve-amount', 'cr-resolve-amount-err');
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('eSIM order refund', () => {
    let fixture: ComponentFixture<EsimRefundDialogComponent>;
    const data: EsimRefundDialogData = { orderId: 'o1', packageName: 'Saudi 1 day', totalSar: 17, refundedSar: 0, remainingSar: 17 };

    beforeEach(async () => {
      configure([{ provide: EsimService, useValue: { refundOrder: (...a: unknown[]) => send(...a) } }], data);
      fixture = await render(EsimRefundDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('missing reason: the textarea is marked, linked and focused', async () => {
      await confirm(fixture);
      expectLinked(fixture, '#esim-refund-reason', 'esim-refund-reason-err');
      expect(send).not.toHaveBeenCalled();
    });

    it('amount too large comes first: focus lands on the amount', async () => {
      await type(fixture, '#esim-refund-amount', '20');
      await confirm(fixture);
      expectLinked(fixture, '#esim-refund-amount', 'esim-refund-amount-err');
    });
  });
});

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, FieldErrorDirective],
  template: `
    <mat-form-field>
      <input matInput id="pw" [formControl]="ctrl" aria-describedby="rules"
        [appFieldError]="error" fieldErrorId="pw-err" />
    </mat-form-field>
    <p id="rules">rules</p>
    @if (error) { <p id="pw-err">{{ error }}</p> }
  `,
})
class MatInputHostComponent {
  ctrl = new FormControl('');
  error: string | null = null;
}

describe('FieldErrorDirective on a matInput (BUG-4210)', () => {
  let fixture: ComponentFixture<MatInputHostComponent>;
  let input: HTMLInputElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [MatInputHostComponent], providers: [provideNoopAnimations()] });
    fixture = TestBed.createComponent(MatInputHostComponent);
    fixture.detectChanges();
    input = fixture.nativeElement.querySelector('#pw');
  });

  it('adds the message id next to the ids already there, and takes it off again', () => {
    expect(input.getAttribute('aria-describedby')).toBe('rules');
    fixture.componentInstance.error = 'too short';
    fixture.detectChanges();
    expect(input.getAttribute('aria-describedby')!.split(' ')).toEqual(jasmine.arrayContaining(['rules', 'pw-err']));
    fixture.componentInstance.error = null;
    fixture.detectChanges();
    expect(input.getAttribute('aria-describedby')).toBe('rules');
  });

  it('sets aria-invalid="true" while the message shows, even though MatInput itself says false', () => {
    fixture.componentInstance.error = 'passwords differ';
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    // Still true after more checks: MatInput's binding doesn't take it back.
    fixture.detectChanges();
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('gives MatInput its own value back when the message goes', () => {
    fixture.componentInstance.error = 'passwords differ';
    fixture.detectChanges();
    fixture.componentInstance.error = null;
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('does not touch the error state, so the form field keeps its look', () => {
    fixture.componentInstance.error = 'passwords differ';
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.mat-form-field-invalid')).toBeNull();
  });
});

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, FieldErrorDirective],
  template: `
    <mat-form-field>
      <input matInput id="req" [formControl]="ctrl" [appFieldError]="error" fieldErrorId="req-err" />
    </mat-form-field>
    @if (error) { <p id="req-err">{{ error }}</p> }
  `,
})
class RequiredMatInputHostComponent {
  ctrl = new FormControl('', Validators.required);
  error: string | null = null;
}

describe('FieldErrorDirective on an empty required matInput (BUG-4210 reopen)', () => {
  it('is "true" while «مطلوب» shows (MatInput alone gives null), and MatInput\'s null comes back after', () => {
    TestBed.configureTestingModule({ imports: [RequiredMatInputHostComponent], providers: [provideNoopAnimations()] });
    const fixture = TestBed.createComponent(RequiredMatInputHostComponent);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('#req') as HTMLInputElement;

    fixture.componentInstance.ctrl.markAsTouched();
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).withContext('MatInput on its own').toBeNull();

    fixture.componentInstance.error = 'required';
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain('req-err');

    fixture.componentInstance.error = null;
    fixture.detectChanges();
    expect(input.hasAttribute('aria-invalid')).toBeFalse();
  });
});
