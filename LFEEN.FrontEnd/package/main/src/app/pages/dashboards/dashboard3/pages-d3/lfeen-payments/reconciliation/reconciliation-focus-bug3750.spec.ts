import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { NEVER, Subject } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LpReconciliationComponent } from './reconciliation.component';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { SweepResult } from '../lfeen-payments.model';

/** Lets the microtask that moves focus run. */
const flush = () => new Promise<void>(r => setTimeout(r));

describe('LpReconciliationComponent «تشغيل المراجعة الآن» focus (BUG-3750)', () => {
  let reply: Subject<SweepResult>;
  let sweep: jasmine.Spy;
  let host: HTMLElement | undefined;

  beforeEach(() => {
    reply = new Subject<SweepResult>();
    sweep = jasmine.createSpy('sweep').and.callFake(() => reply);
    TestBed.configureTestingModule({
      imports: [LpReconciliationComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideNoopAnimations(),
        // The day's data never arrives: the page stays on its loading state, the header (and the button) is what's tested.
        { provide: LfeenPaymentsService, useValue: { reconciliation: () => NEVER, sweep } },
        { provide: LoginService, useValue: { permissions: signal(['lfeenpayments.operations']) } },
        provideRouter([]),
      ],
    });
  });

  function setup() {
    const fixture = TestBed.createComponent(LpReconciliationComponent);
    host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host); // focus only works on elements in the page
    fixture.detectChanges();
    const button = () => fixture.nativeElement.querySelector('[data-sweep]') as HTMLButtonElement;
    return { fixture, button };
  }

  afterEach(() => host?.remove());

  it('keeps focus on the button while the sweep runs and ignores another press', () => {
    const { fixture, button } = setup();
    const btn = button();
    btn.focus();
    btn.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.sweeping).toBeTrue();
    expect(btn.disabled).toBeFalse();
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(btn);
    btn.click();
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('puts focus back on the button after a successful sweep', async () => {
    const { fixture, button } = setup();
    button().click();
    button().blur(); // focus lost, as before the fix
    reply.next({});
    await flush();
    expect(fixture.componentInstance.sweepResult).toEqual({});
    expect(document.activeElement).toBe(button());
    expect(button().hasAttribute('aria-disabled')).toBeFalse();
  });

  for (const status of [500, 409, 0]) {
    it(`puts focus back on the button after a ${status}`, async () => {
      const { fixture, button } = setup();
      button().click();
      button().blur();
      reply.error(new HttpErrorResponse({ status }));
      await flush();
      expect(fixture.componentInstance.sweepError).toBeTruthy();
      expect(document.activeElement).toBe(button());
    });
  }

  it('leaves focus the admin moved elsewhere while the sweep ran', async () => {
    const { button } = setup();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    button().click();
    outside.focus();
    reply.next({});
    await flush();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
