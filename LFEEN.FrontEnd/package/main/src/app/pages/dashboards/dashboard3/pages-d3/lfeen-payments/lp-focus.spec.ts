import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { lpFocusAfterRender } from './lp-focus';
import { LpConfirmDialogComponent } from './lp-confirm-dialog/lp-confirm-dialog.component';
import { LpEventDialogComponent } from './event-dialog/event-dialog.component';
import { LfeenPaymentsService } from '../../services/lfeen-payments.service';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { PayEvent } from './lfeen-payments.model';

/** Lets the microtask that moves focus run. */
const flush = () => new Promise<void>(r => setTimeout(r));

describe('Lfeen Payments focus after actions (BUG-4112)', () => {
  describe('lpFocusAfterRender', () => {
    let box: HTMLDivElement;
    let target: HTMLButtonElement;
    let sibling: HTMLButtonElement;
    let outside: HTMLButtonElement;

    beforeEach(() => {
      box = document.createElement('div');
      box.innerHTML = '<button id="t">t</button><button id="s">s</button>';
      outside = document.createElement('button');
      document.body.append(box, outside);
      target = box.querySelector('#t')!;
      sibling = box.querySelector('#s')!;
    });

    afterEach(() => {
      box.remove();
      outside.remove();
    });

    it('focuses the target when focus was lost to <body>', async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      lpFocusAfterRender({ alive: () => true, target: () => target });
      await flush();
      expect(document.activeElement).toBe(target);
    });

    it('moves focus that is still inside `within`', async () => {
      sibling.focus();
      lpFocusAfterRender({ alive: () => true, target: () => target, within: () => box });
      await flush();
      expect(document.activeElement).toBe(target);
    });

    it('leaves focus the user put somewhere else', async () => {
      outside.focus();
      lpFocusAfterRender({ alive: () => true, target: () => target, within: () => box });
      await flush();
      expect(document.activeElement).toBe(outside);
    });

    it('does nothing once the component is destroyed', async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const cdr = jasmine.createSpyObj('cdr', ['detectChanges']);
      lpFocusAfterRender({ cdr, alive: () => false, target: () => target });
      await flush();
      expect(cdr.detectChanges).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(target);
    });

    it('renders first, then looks the target up', async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const cdr = jasmine.createSpyObj('cdr', ['detectChanges']);
      lpFocusAfterRender({ cdr, alive: () => true, target: () => target });
      expect(cdr.detectChanges).toHaveBeenCalledTimes(1);
      await flush();
      expect(document.activeElement).toBe(target);
    });
  });

  describe('LpConfirmDialogComponent (approve domain, reject document, systems, keys)', () => {
    beforeEach(() => {
      TestBed.configureTestingModule({ imports: [LpConfirmDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)] });
    });

    function setup() {
      const fixture = TestBed.createComponent(LpConfirmDialogComponent);
      fixture.componentRef.setInput('titleKey', 'x');
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.lp-dlg-foot button') as NodeListOf<HTMLButtonElement>;
      return { fixture, confirm: buttons[buttons.length - 1] };
    }

    it('keeps focus on the confirm button while busy and ignores presses', () => {
      const { fixture, confirm } = setup();
      const emitted = spyOn(fixture.componentInstance.confirmed, 'emit');
      confirm.focus();
      fixture.componentRef.setInput('busy', true);
      fixture.detectChanges();
      expect(confirm.disabled).toBeFalse();
      expect(confirm.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(confirm);
      confirm.click();
      expect(emitted).not.toHaveBeenCalled();
    });

    it('puts focus back on the confirm button when the call fails', async () => {
      const { fixture, confirm } = setup();
      fixture.componentRef.setInput('busy', true);
      fixture.detectChanges();
      confirm.blur(); // focus lost, as before the fix
      fixture.componentRef.setInput('busy', false);
      fixture.componentRef.setInput('error', 'failed');
      fixture.detectChanges();
      await flush();
      expect(document.activeElement).toBe(confirm);
      expect(confirm.hasAttribute('aria-disabled')).toBeFalse();
    });

    it('does not move focus when busy ends without an error', async () => {
      const { fixture, confirm } = setup();
      fixture.componentRef.setInput('busy', true);
      fixture.detectChanges();
      confirm.blur();
      fixture.componentRef.setInput('busy', false);
      fixture.detectChanges();
      await flush();
      expect(document.activeElement).not.toBe(confirm);
    });
  });

  describe('LpEventDialogComponent redelivery', () => {
    let reply: Subject<PayEvent>;

    beforeEach(() => {
      reply = new Subject<PayEvent>();
      TestBed.configureTestingModule({
        imports: [LpEventDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          { provide: LfeenPaymentsService, useValue: { event: () => of({ payload: {} }), redeliverEvent: () => reply } },
          { provide: LoginService, useValue: { permissions: signal(['lfeenpayments.operations']) } },
          { provide: CopyService, useValue: { copy: () => true } },
        ],
      });
    });

    function setup(startConfirming = true) {
      const fixture = TestBed.createComponent(LpEventDialogComponent);
      fixture.componentRef.setInput('event', { id: 'e1', publicId: 'evt_1', type: 'payment.succeeded', canRedeliver: true } as PayEvent);
      fixture.componentRef.setInput('startConfirming', startConfirming);
      fixture.detectChanges();
      const q = (s: string) => fixture.nativeElement.querySelector(s) as HTMLButtonElement | null;
      return { fixture, q };
    }

    it('keeps focus on «تأكيد إعادة الإرسال» while the call runs', () => {
      const { fixture, q } = setup();
      const confirm = q('[data-ev-confirm]')!;
      confirm.focus();
      confirm.click();
      fixture.detectChanges();
      expect(fixture.componentInstance.busy).toBeTrue();
      expect(confirm.disabled).toBeFalse();
      expect(confirm.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(confirm);
    });

    it('moves focus to «إغلاق» after a redelivery', async () => {
      const { fixture, q } = setup();
      q('[data-ev-confirm]')!.focus();
      q('[data-ev-confirm]')!.click();
      reply.next({ id: 'e1', canRedeliver: false } as PayEvent);
      await flush();
      expect(q('[data-ev-confirm]')).toBeNull();
      expect(document.activeElement).toBe(q('[data-ev-close]'));
      expect(fixture.componentInstance.done).toBeTrue();
    });

    it('Esc after a failed redelivery leaves the confirmation with focus on «إعادة الإرسال»', async () => {
      const { fixture, q } = setup();
      const confirm = q('[data-ev-confirm]')!;
      confirm.focus();
      confirm.click();
      reply.error(new HttpErrorResponse({ status: 500 }));
      await flush();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await flush();
      expect(fixture.componentInstance.confirming).toBeFalse();
      expect(q('[data-ev-confirm]')).toBeNull();
      expect(document.activeElement).toBe(q('[data-ev-redeliver]'));
    });

    it('«رجوع» leaves the confirmation with focus on «إعادة الإرسال»', async () => {
      const { q } = setup();
      const back = q('.lp-dlg-foot button:not([data-ev-confirm])')!;
      back.focus();
      back.click();
      await flush();
      expect(document.activeElement).toBe(q('[data-ev-redeliver]'));
    });

    it('the drawer\'s «إعادة الإرسال» opens the confirmation with focus on «تأكيد إعادة الإرسال» (BUG-3734)', async () => {
      const { fixture, q } = setup(false);
      const redeliver = q('[data-ev-redeliver]')!;
      redeliver.focus();
      redeliver.click();
      await flush();
      expect(fixture.componentInstance.confirming).toBeTrue();
      expect(fixture.componentInstance.error).toBeNull();
      expect(q('[data-ev-redeliver]')).toBeNull();
      expect(document.activeElement).toBe(q('[data-ev-confirm]'));
    });

    it('full keyboard path: «إعادة الإرسال» → confirm → success ends on «إغلاق» (BUG-3734)', async () => {
      const { q } = setup(false);
      q('[data-ev-redeliver]')!.focus();
      q('[data-ev-redeliver]')!.click();
      await flush();
      (document.activeElement as HTMLElement).click();
      reply.next({ id: 'e1', canRedeliver: false } as PayEvent);
      await flush();
      expect(document.activeElement).toBe(q('[data-ev-close]'));
    });

    for (const status of [500, 409, 504]) {
      it(`puts focus back on the confirm button after a ${status}`, async () => {
        const { fixture, q } = setup();
        const confirm = q('[data-ev-confirm]')!;
        confirm.click();
        confirm.blur(); // focus lost, as before the fix
        reply.error(new HttpErrorResponse({ status }));
        await flush();
        expect(fixture.componentInstance.error).toBeTruthy();
        expect(document.activeElement).toBe(confirm);
      });
    }
  });
});
