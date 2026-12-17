import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgZone, provideZoneChangeDetection } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconBuildingBank, IconCheck, IconX } from 'angular-tabler-icons/icons';
import { NEVER, Subject } from 'rxjs';

import { RequestBankUpdateDialogComponent, RequestBankUpdateDialogData } from './request-bank-update-dialog.component';
import { AccountProfileChangesService } from '../../../../services/account-profile-changes.service';

/** Real timers on purpose: the bug was a race between setTimeout and the app's coalesced render. */
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

describe('RequestBankUpdateDialogComponent (BUG-3632)', () => {
  let fixture: ComponentFixture<RequestBankUpdateDialogComponent>;
  let response: Subject<unknown>;
  let requestBankUpdate: jasmine.Spy;
  let zone: NgZone;

  async function setup(data: RequestBankUpdateDialogData = { accountId: 'a1', accountName: 'شقق الواحة (حساب تجريبي)' }) {
    response = new Subject();
    requestBankUpdate = jasmine.createSpy('requestBankUpdate').and.callFake(() => response);
    TestBed.configureTestingModule({
      imports: [
        RequestBankUpdateDialogComponent,
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAlertCircle, IconBuildingBank, IconCheck, IconX }),
      ],
      providers: [
        // Same as app.config: the app's own render waits for the next animation frame.
        provideZoneChangeDetection({ eventCoalescing: true }),
        { provide: AccountProfileChangesService, useValue: { requestBankUpdate } },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });
    fixture = TestBed.createComponent(RequestBankUpdateDialogComponent);
    zone = TestBed.inject(NgZone);
    // No auto change detection: the test renders by hand, so after the answer arrives nothing is
    // rendered unless the dialog does it itself — the worst case of the app's coalesced render.
    fixture.detectChanges();
    // NgModel writes its first value in a microtask; typing before that would be overwritten.
    await fixture.whenStable();
  }

  const q = <T extends Element = HTMLElement>(sel: string) => fixture.nativeElement.querySelector(sel) as T | null;
  const sendButton = () => q<HTMLButtonElement>('.d3c__btn--primary')!;

  function typeReason(text: string) {
    const ta = q<HTMLTextAreaElement>('#rbu-reason')!;
    ta.value = text;
    ta.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  /** Click "Send" like a user (the button keeps focus), then answer inside the zone like HttpClient. */
  async function sendAndAnswer(answer: (s: Subject<unknown>) => void) {
    typeReason('رفض البنك التحويل الأخير');
    await fixture.whenStable();
    sendButton().focus();
    zone.run(() => sendButton().click());
    fixture.detectChanges();          // the "loading" state is on screen: controls disabled, focus lost
    await fixture.whenStable();
    zone.run(() => answer(response)); // …and nothing renders the answer for us

    await wait(30);
  }

  afterEach(() => fixture?.destroy());

  it('success: focus moves to the "sent" message, not <body>', async () => {
    await setup();
    await sendAndAnswer(s => { s.next({}); s.complete(); });
    expect(document.activeElement).toBe(q('section.d3c--success'));
  });

  for (const status of [0, 400, 403, 404, 500]) {
    it(`error ${status}: focus returns to an enabled reason box that keeps the text`, async () => {
      await setup();
      await sendAndAnswer(s => s.error(new HttpErrorResponse({ status })));
      const ta = q<HTMLTextAreaElement>('#rbu-reason')!;
      expect(ta.disabled).toBeFalse();
      expect(document.activeElement).toBe(ta);
      expect(ta.value).toBe('رفض البنك التحويل الأخير');
      expect(q('.d3c__error[role=alert]')).not.toBeNull();
    });
  }

  // BUG-4199: the owner already submitted a new IBAN — say so instead of a generic error.
  for (const error of [{ status: 409 }, { status: 400, error: { errorCode: 'BANK_CHANGE_PENDING' } }]) {
    it(`${error.status} ${error.error?.errorCode ?? ''}: shows "already pending"`, async () => {
      await setup();
      await sendAndAnswer(s => s.error(new HttpErrorResponse(error)));
      expect(q('.d3c__error[role=alert]')!.textContent).toContain('d3.reviewAccount.bankUpdate.alreadyPending');
    });
  }

  it('closing the dialog before the answer arrives throws nothing and focuses nothing in it', async () => {
    await setup();
    typeReason('سبب');
    zone.run(() => sendButton().click());
    fixture.destroy();
    expect(() => zone.run(() => { response.next({}); response.complete(); })).not.toThrow();
    await wait(30);
    expect(document.activeElement).toBe(document.body);
  });

  it('a double click still sends one request', async () => {
    await setup();
    typeReason('سبب');
    zone.run(() => { sendButton().click(); sendButton().click(); });
    expect(requestBankUpdate).toHaveBeenCalledTimes(1);
  });

  it('shows the account name, or the no-name wording when there is none', async () => {
    await setup({ accountId: 'a1', accountName: 'شقق الواحة (حساب تجريبي)' });
    expect(q('#rbu-message')!.textContent).toContain('d3.reviewAccount.bankUpdate.message');
    fixture.destroy();
    TestBed.resetTestingModule();

    await setup({ accountId: 'a1', accountName: '' });
    expect(q('#rbu-message')!.textContent).toContain('d3.reviewAccount.bankUpdate.messageNoName');
  });
});
