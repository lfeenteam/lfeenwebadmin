import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgZone, provideZoneChangeDetection, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconChevronDown, IconX } from 'angular-tabler-icons/icons';
import { NEVER, Subject } from 'rxjs';

import { ServiceFaqDialogComponent, ServiceFaqDialogData } from './service-faq-dialog.component';
import { ServiceFaqService } from '../../services/service-faq.service';
import { CoreService } from 'src/app/services/core.service';

/** Real timers on purpose: focus is moved in a setTimeout after the error render. */
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const KEY_EXISTS = 'يوجد سؤال بنفس المعرّف.';

describe('ServiceFaqDialogComponent (BUG-3677)', () => {
  let fixture: ComponentFixture<ServiceFaqDialogComponent>;
  let response: Subject<unknown>;
  let create: jasmine.Spy;
  let close: jasmine.Spy;
  let zone: NgZone;

  async function setup(data: ServiceFaqDialogData = { nextOrder: 3 }) {
    response = new Subject();
    create = jasmine.createSpy('create').and.callFake(() => response);
    close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [
        ServiceFaqDialogComponent,
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAlertCircle, IconChevronDown, IconX }),
      ],
      providers: [
        provideZoneChangeDetection({ eventCoalescing: true }),
        provideNoopAnimations(),
        { provide: ServiceFaqService, useValue: { create, update: create } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ dir: 'rtl' }) } },
        { provide: MatDialogRef, useValue: { close, disableClose: false, backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });
    fixture = TestBed.createComponent(ServiceFaqDialogComponent);
    zone = TestBed.inject(NgZone);
    // Attached to the page so focus and scrolling are real.
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    // A short scroll area like the real dialog's (the bug: the key row sat below its bottom edge).
    const body = q('.faq-dialog-body')!;
    body.style.maxHeight = '160px';
    body.style.overflowY = 'auto';
    await fixture.whenStable();
  }

  const q = <T extends Element = HTMLElement>(sel: string) => fixture.nativeElement.querySelector(sel) as T | null;
  const saveButton = () => q<HTMLButtonElement>('.submit-btn')!;

  function fillValid(key = 'qa-test-key') {
    fixture.componentInstance.form.patchValue({
      key,
      category: 'Locks',
      questionAr: 'لماذا لم يُفتح القفل؟',
      questionEn: 'Why did the lock not open?',
      answerAr: 'تأكّد من تفعيل البلوتوث.',
      answerEn: 'Make sure Bluetooth is on.',
    });
    fixture.detectChanges();
  }

  /** Click "Create" like a user (the button keeps focus), then answer inside the zone like HttpClient. */
  async function saveAndFail(error: HttpErrorResponse) {
    fillValid();
    saveButton().focus();
    zone.run(() => saveButton().click());
    fixture.detectChanges();          // "saving": the button is disabled, focus drops to <body>
    await fixture.whenStable();
    zone.run(() => response.error(error));
    await wait(30);
    fixture.detectChanges();
  }

  /** The element is inside the visible part of the dialog's scroll area. */
  function isVisibleInBody(el: Element): boolean {
    const box = q('.faq-dialog-body')!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  }

  afterEach(() => {
    fixture?.nativeElement.remove();
    fixture?.destroy();
  });

  it('409: focuses the key, scrolls it into view, and ties the server message to it', async () => {
    await setup();
    await saveAndFail(new HttpErrorResponse({
      status: 409, error: { success: false, errorCode: 'STAFF_FAQ_KEY_EXISTS', message: KEY_EXISTS },
    }));

    const key = q<HTMLInputElement>('#sfq-key')!;
    expect(document.activeElement).toBe(key);
    expect(key.getAttribute('aria-invalid')).toBe('true');
    expect(key.getAttribute('aria-describedby')).toBe('sfq-key-error');
    const msg = q('#sfq-key-error')!;
    expect(msg.textContent!.trim()).toBe(KEY_EXISTS);
    expect(isVisibleInBody(msg)).toBeTrue();
    expect(key.value).toBe('qa-test-key');         // what was typed is kept
    expect(close).not.toHaveBeenCalled();
  });

  it('400 with two field errors: focuses the first one on screen, marks both', async () => {
    await setup();
    await saveAndFail(new HttpErrorResponse({
      status: 400,
      error: {
        success: false, errorCode: 'VALIDATION_ERROR', message: 'x',
        errors: [
          { field: 'key', message: 'المعرّف مستخدم بالفعل.' },
          { field: 'questionEn', message: 'السؤال بالإنجليزي بحد أقصى 500 حرف.' },
        ],
      },
    }));

    expect(document.activeElement).toBe(q('#sfq-questionEn'));
    expect(q('#sfq-questionEn')!.getAttribute('aria-describedby')).toBe('sfq-questionEn-error');
    expect(q('#sfq-key')!.getAttribute('aria-invalid')).toBe('true');
    expect(q('#sfq-questionAr')!.getAttribute('aria-invalid')).toBeNull();
  });

  for (const status of [0, 500]) {
    it(`${status}: keeps the banner above the buttons and marks no field`, async () => {
      await setup();
      await saveAndFail(new HttpErrorResponse({ status }));

      expect(q('.form-error-banner[role=alert]')).not.toBeNull();
      expect(fixture.nativeElement.querySelectorAll('[aria-invalid="true"]').length).toBe(0);
    });
  }

  it('editing the key clears the server error and its aria state', async () => {
    await setup();
    await saveAndFail(new HttpErrorResponse({ status: 409, error: { message: KEY_EXISTS } }));
    const key = q<HTMLInputElement>('#sfq-key')!;
    key.value = 'qa-test-key-2';
    key.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(key.getAttribute('aria-invalid')).toBeNull();
    expect(key.getAttribute('aria-describedby')).toBeNull();
    expect(q('#sfq-key-error')).toBeNull();
  });

  it('local validation: a bad key sends nothing and focuses the key', async () => {
    await setup();
    fillValid('bad key!');
    zone.run(() => saveButton().click());
    await wait(30);

    expect(create).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(q('#sfq-key'));
    expect(q('#sfq-key')!.getAttribute('aria-describedby')).toBe('sfq-key-error');
  });

  it('local validation: an empty form focuses the first field (Arabic question)', async () => {
    await setup();
    zone.run(() => saveButton().click());
    await wait(30);

    expect(create).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(q('#sfq-questionAr'));
    expect(q('#sfq-category')!.getAttribute('aria-describedby')).toBe('sfq-category-error');
  });

  it('closing the dialog before the answer arrives throws nothing', async () => {
    await setup();
    fillValid();
    zone.run(() => saveButton().click());
    fixture.nativeElement.remove();
    fixture.destroy();
    expect(() => zone.run(() => response.error(new HttpErrorResponse({ status: 409 })))).not.toThrow();
    await wait(30);
  });

  it('success still closes with the saved row', async () => {
    await setup();
    fillValid();
    zone.run(() => saveButton().click());
    const dto = { id: 'f1', key: 'qa-test-key' };
    zone.run(() => { response.next(dto); response.complete(); });
    expect(close).toHaveBeenCalledWith(dto);
  });
});
