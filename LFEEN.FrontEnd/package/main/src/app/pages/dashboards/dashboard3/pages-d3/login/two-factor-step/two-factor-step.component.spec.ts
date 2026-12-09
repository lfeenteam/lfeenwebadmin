import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { TranslateModule } from '@ngx-translate/core';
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
