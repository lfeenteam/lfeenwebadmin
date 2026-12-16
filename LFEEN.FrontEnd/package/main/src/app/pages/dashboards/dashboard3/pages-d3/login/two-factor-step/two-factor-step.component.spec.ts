import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { of, throwError } from 'rxjs';
import { TwoFactorStepComponent } from './two-factor-step.component';
import { LoginService } from '../../../services/login/login.service';
import { LoginResponse, TwoFactorChallenge, TwoFactorMethod } from '../../../interfaces/login.model';

describe('TwoFactorStepComponent (TAS-2362)', () => {
  let fixture: ComponentFixture<TwoFactorStepComponent>;
  let component: TwoFactorStepComponent;
  let loginService: jasmine.SpyObj<LoginService>;

  const session = { accessToken: 'access' } as LoginResponse;
  const tokenFor = (lifetimeSeconds: number) => {
    const now = Math.floor(Date.now() / 1000);
    return ['e30', btoa(JSON.stringify({ iat: now, exp: now + lifetimeSeconds })), 'sig'].join('.');
  };

  function create(methods: TwoFactorMethod[], token = tokenFor(300)): void {
    const challenge: TwoFactorChallenge = {
      success: false,
      requiresTwoFactor: true,
      twoFactorToken: token,
      twoFactorMethods: methods,
    };
    fixture = TestBed.createComponent(TwoFactorStepComponent);
    component = fixture.componentInstance;
    component.challenge = challenge;
    component.email = 'admin@example.com';
    component.rememberMe = true;
    fixture.detectChanges();
  }

  const http401 = (body: object = { message: 'Invalid code' }) =>
    new HttpErrorResponse({ status: 401, error: body });

  beforeEach(() => {
    loginService = jasmine.createSpyObj<LoginService>('LoginService', ['sendTwoFactorCode', 'verifyTwoFactor']);
    loginService.sendTwoFactorCode.and.returnValue(of({ success: true }));
    loginService.verifyTwoFactor.and.returnValue(of(session));

    TestBed.configureTestingModule({
      imports: [TwoFactorStepComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [{ provide: LoginService, useValue: loginService }],
    });
  });

  afterEach(() => fixture?.destroy());

  it('starts on the authenticator and shows tabs when both live methods are on', () => {
    create(['Authenticator', 'Email', 'RecoveryCode']);
    expect(component.method()).toBe('Authenticator');
    expect(fixture.nativeElement.querySelectorAll('.tf-tab').length).toBe(2);
    expect(loginService.sendTwoFactorCode).not.toHaveBeenCalled();
  });

  it('goes straight to email and sends the code when email is the only method', () => {
    create(['Email']);
    expect(component.method()).toBe('Email');
    expect(fixture.nativeElement.querySelector('.tf-tabs')).toBeNull();
    expect(loginService.sendTwoFactorCode).toHaveBeenCalledTimes(1);
    expect(component.resendIn()).toBe(60);
  });

  it('sends the email code only once when switching tabs back and forth', () => {
    create(['Authenticator', 'Email']);
    component.selectMethod('Email');
    component.selectMethod('Authenticator');
    component.selectMethod('Email');
    expect(loginService.sendTwoFactorCode).toHaveBeenCalledTimes(1);
  });

  it('offers the recovery code link only when the server lists RecoveryCode', () => {
    create(['Authenticator']);
    expect(fixture.nativeElement.textContent).not.toContain('d3.loginPage.twoFactor.useRecovery');

    fixture.destroy();
    create(['Authenticator', 'RecoveryCode']);
    expect(fixture.nativeElement.textContent).toContain('d3.loginPage.twoFactor.useRecovery');
  });

  it('verifies as soon as six digits are typed, dropping spaces', () => {
    create(['Authenticator']);
    const completed = jasmine.createSpy('completed');
    component.completed.subscribe(completed);

    component.code.setValue('123 456');

    expect(loginService.verifyTwoFactor).toHaveBeenCalledWith(
      { twoFactorToken: component.challenge.twoFactorToken, method: 'Authenticator', code: '123456' },
      true
    );
    expect(completed).toHaveBeenCalledWith(session);
  });

  it('sends a recovery code as typed (trimmed) with method RecoveryCode', () => {
    create(['Authenticator', 'RecoveryCode']);
    component.useRecoveryCode();
    component.code.setValue('  abcde-12345 ');
    component.verify();

    expect(loginService.verifyTwoFactor).toHaveBeenCalledWith(
      jasmine.objectContaining({ method: 'RecoveryCode', code: 'abcde-12345' }),
      true
    );
  });

  it('submits through verify() without letting the browser reload the page', () => {
    create(['Authenticator', 'RecoveryCode']);
    component.useRecoveryCode();
    component.code.setValue('abcde-12345');

    const form: HTMLFormElement = fixture.nativeElement.querySelector('form');
    const submit = new Event('submit', { cancelable: true });
    form.dispatchEvent(submit);

    expect(submit.defaultPrevented).toBeTrue();
    expect(loginService.verifyTwoFactor).toHaveBeenCalledTimes(1);
  });

  it('shows the server message and clears the code on a wrong code', () => {
    create(['Authenticator']);
    loginService.verifyTwoFactor.and.returnValue(throwError(() => http401({ message: 'رمز التحقق غير صحيح' })));

    component.code.setValue('000000');

    expect(component.error()).toBe('رمز التحقق غير صحيح');
    expect(component.code.value).toBe('');
  });

  it('blocks sending during a 429 wait', () => {
    create(['Authenticator']);
    loginService.verifyTwoFactor.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 429, headers: new HttpHeaders({ 'Retry-After': '30' }) }))
    );

    component.code.setValue('111111');
    expect(component.blockedFor()).toBe(30);

    component.code.setValue('222222');
    expect(loginService.verifyTwoFactor).toHaveBeenCalledTimes(1);
  });

  it('counts the 429 alert down with the button and clears it when the wait ends (BUG-4018)', fakeAsync(() => {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {
      d3: {
        loginPage: {
          twoFactor: {
            waitSeconds: { one: 'Wait 1 second', other: 'Wait {{count}} seconds' },
            errors: {
              title: "Couldn't verify",
              tooManyTitle: 'Too many attempts',
              tooManyAttempts: { one: 'Try again in 1 second.', other: 'Try again in {{count}} seconds.' },
            },
          },
        },
      },
    });
    translate.use('en');
    create(['Authenticator']);
    loginService.verifyTwoFactor.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 429, headers: new HttpHeaders({ 'Retry-After': '3' }) }))
    );

    const el: HTMLElement = fixture.nativeElement;
    const alert = () => el.querySelector('.form-alert')?.textContent ?? null;
    const button = () => (el.querySelector('.login-button') as HTMLButtonElement);
    const inputHasError = () => el.querySelector('.input-control')!.classList.contains('has-error');

    // The ticker runs from ngOnInit; land the 429 mid-second, as on a real screen.
    tick(800);
    component.code.setValue('111111');
    fixture.detectChanges();
    expect(alert()).toContain('Too many attempts');
    expect(alert()).toContain('Try again in 3 seconds.');
    expect(button().textContent).toContain('Wait 3 seconds');
    expect(button().disabled).toBeTrue();

    // First tick lands 0.2s later: the wait must not shrink early.
    tick(200);
    fixture.detectChanges();
    expect(alert()).toContain('Try again in 3 seconds.');
    expect(button().textContent).toContain('Wait 3 seconds');

    tick(1000);
    fixture.detectChanges();
    expect(alert()).toContain('Try again in 2 seconds.');
    expect(button().textContent).toContain('Wait 2 seconds');
    expect(inputHasError()).toBeFalse();

    // The wait is over: no stale alert, no red field, the button works again.
    tick(2000);
    fixture.detectChanges();
    expect(component.blockedFor()).toBe(0);
    expect(component.error()).toBeNull();
    expect(alert()).toBeNull();
    expect(inputHasError()).toBeFalse();
    expect(button().disabled).toBeFalse();
    expect(button().textContent).not.toContain('Wait');

    // A new code is sent normally after the wait.
    loginService.verifyTwoFactor.and.returnValue(of(session));
    component.code.setValue('222222');
    expect(loginService.verifyTwoFactor).toHaveBeenCalledTimes(2);
    fixture.destroy();
  }));

  describe('method tabs keyboard (BUG-3863)', () => {
    const tabs = (): HTMLButtonElement[] => Array.from(fixture.nativeElement.querySelectorAll('[role="tab"]'));
    const tab = (method: string) => fixture.nativeElement.querySelector(`#tf-tab-${method}`) as HTMLButtonElement;
    const panel = () => fixture.nativeElement.querySelector('#tf-panel') as HTMLElement;
    const press = (el: HTMLElement, key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event;
    };
    /** The roving directive re-syncs tabindex from a MutationObserver: let it run. */
    const settle = async () => {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    };

    function createTabs(dir: 'rtl' | 'ltr'): void {
      create(['Authenticator', 'Email', 'RecoveryCode']);
      (fixture.nativeElement as HTMLElement).style.direction = dir;
    }

    it('gives one Tab stop (the selected tab) and links each tab to the panel', () => {
      createTabs('rtl');
      expect(tabs().map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1']);
      expect(tabs().every((t) => t.getAttribute('aria-controls') === 'tf-panel')).toBeTrue();
      expect(panel().getAttribute('role')).toBe('tabpanel');
      expect(panel().getAttribute('aria-labelledby')).toBe('tf-tab-Authenticator');
    });

    it('moves focus with the arrows by reading direction (RTL: left = next) without picking or sending', () => {
      createTabs('rtl');
      tab('Authenticator').focus();

      const left = press(tab('Authenticator'), 'ArrowLeft');
      expect(left.defaultPrevented).toBeTrue();
      expect(document.activeElement).toBe(tab('Email'));
      expect(component.method()).toBe('Authenticator');
      expect(loginService.sendTwoFactorCode).not.toHaveBeenCalled();

      press(tab('Email'), 'ArrowRight');
      expect(document.activeElement).toBe(tab('Authenticator'));
    });

    it('follows LTR in English (right = next) and supports Home / End', () => {
      createTabs('ltr');
      tab('Authenticator').focus();

      press(tab('Authenticator'), 'ArrowRight');
      expect(document.activeElement).toBe(tab('Email'));

      press(tab('Email'), 'Home');
      expect(document.activeElement).toBe(tab('Authenticator'));

      press(tab('Authenticator'), 'End');
      expect(document.activeElement).toBe(tab('Email'));
      expect(component.method()).toBe('Authenticator');
    });

    it('moves the Tab stop and the panel label when a tab is picked', async () => {
      createTabs('rtl');
      tab('Email').click();
      await settle();

      expect(component.method()).toBe('Email');
      expect(loginService.sendTwoFactorCode).toHaveBeenCalledTimes(1);
      expect(tab('Email').getAttribute('tabindex')).toBe('0');
      expect(tab('Authenticator').getAttribute('tabindex')).toBe('-1');
      expect(panel().getAttribute('aria-labelledby')).toBe('tf-tab-Email');
    });

    it('drops the tabpanel role when there are no tabs (single method / recovery code)', () => {
      create(['Authenticator', 'RecoveryCode']);
      expect(fixture.nativeElement.querySelector('[role="tablist"]')).toBeNull();
      expect(panel().hasAttribute('role')).toBeFalse();
      expect(panel().hasAttribute('aria-labelledby')).toBeFalse();

      fixture.destroy();
      create(['Authenticator', 'Email', 'RecoveryCode']);
      component.useRecoveryCode();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role="tablist"]')).toBeNull();
      expect(panel().hasAttribute('role')).toBeFalse();
    });
  });

  it('hands back with "expired" when the server names the token', () => {
    create(['Authenticator']);
    const exit = jasmine.createSpy('exit');
    component.exit.subscribe(exit);
    loginService.verifyTwoFactor.and.returnValue(
      throwError(() => http401({ errorCode: 'InvalidTwoFactorToken', message: 'expired' }))
    );

    component.code.setValue('123456');
    expect(exit).toHaveBeenCalledWith('expired');
  });

  it('hands back with "expired" once the token lifetime runs out on screen', fakeAsync(() => {
    create(['Authenticator'], tokenFor(5));
    const exit = jasmine.createSpy('exit');
    component.exit.subscribe(exit);

    tick(4000);
    expect(exit).not.toHaveBeenCalled();
    tick(1500);
    expect(exit).toHaveBeenCalledWith('expired');
    fixture.destroy();
  }));
});
