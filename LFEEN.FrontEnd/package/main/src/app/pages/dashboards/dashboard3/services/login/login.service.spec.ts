import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { LoginService } from './login.service';
import { LoginResponse, LoginResult, TwoFactorChallenge, isTwoFactorChallenge } from '../../interfaces/login.model';
import { environment } from 'src/environments/environment';

describe('LoginService', () => {
  let service: LoginService;
  let http: HttpTestingController;

  const response: LoginResponse = {
    accessToken: 'access',
    refreshToken: 'refresh',
    accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    refreshTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    userId: 'admin-1',
    fullName: 'Admin',
    email: 'admin@example.com',
    roles: [],
    permissions: [],
    sidebar: [],
  };

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(LoginService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    service.logout({ revokeOnServer: false });
    localStorage.clear();
  });

  const loginReq = () => http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/auth/Login'));

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('sends the web channel and no deviceId with the login (TAS-2642)', () => {
    service.login({ email: 'admin@example.com', password: 'secret' }).subscribe();

    const req = loginReq();
    expect(req.request.body).toEqual({ email: 'admin@example.com', password: 'secret', channel: 'web' });
    expect('deviceId' in req.request.body).toBeFalse();
    req.flush(response);
  });

  it('stays on the web channel even if a caller passes other channel fields', () => {
    service.login({ email: 'a@b.c', password: 'x', channel: 'mobile', deviceId: 'DEVICE-1' }).subscribe();

    const req = loginReq();
    expect(req.request.body).toEqual({ email: 'a@b.c', password: 'x', channel: 'web' });
    req.flush(response);
  });

  it('stores the session from the unchanged response shape', () => {
    service.login({ email: 'admin@example.com', password: 'secret' }, true).subscribe();
    loginReq().flush(response);

    expect(service.getToken()).toBe('access');
    expect(service.getRefreshToken()).toBe('refresh');
    expect(service.isLoggedIn()).toBeTrue();
    expect(service.getRememberMe()).toBeTrue();
    expect(service.getUser()?.userId).toBe('admin-1');
  });

  it('passes a ValidationChannelInvalid error through to the caller', () => {
    let error: any;
    service.login({ email: 'a@b.c', password: 'x' }).subscribe({ error: (e) => (error = e) });

    loginReq().flush(
      { errorCode: 'ValidationChannelInvalid', message: 'Invalid channel' },
      { status: 400, statusText: 'Bad Request' }
    );

    expect(error?.status).toBe(400);
    expect(error?.error?.errorCode).toBe('ValidationChannelInvalid');
    expect(service.isLoggedIn()).toBeFalse();
  });

  describe('two-step verification (TAS-2362)', () => {
    const challenge: TwoFactorChallenge = {
      success: false,
      requiresTwoFactor: true,
      message: 'Two-factor required',
      twoFactorToken: 'challenge-token',
      twoFactorMethods: ['Authenticator', 'Email', 'RecoveryCode'],
    };

    it('returns the challenge from login without storing any session', () => {
      let result: LoginResult | undefined;
      service.login({ email: 'admin@example.com', password: 'secret' }, true).subscribe((r) => (result = r));
      loginReq().flush(challenge);

      expect(isTwoFactorChallenge(result)).toBeTrue();
      expect(service.getToken()).toBeNull();
      expect(service.getRefreshToken()).toBeNull();
      expect(service.isLoggedIn()).toBeFalse();
      expect(service.getRememberMe()).toBeFalse();
      // The challenge token is for memory only.
      expect(JSON.stringify({ ...localStorage })).not.toContain('challenge-token');
    });

    it('starts the session once the code is verified', () => {
      service
        .verifyTwoFactor({ twoFactorToken: 'challenge-token', method: 'Authenticator', code: '123456' }, true)
        .subscribe();

      const req = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/auth/2fa/verify'));
      expect(req.request.body).toEqual({ twoFactorToken: 'challenge-token', method: 'Authenticator', code: '123456' });
      req.flush(response);

      expect(service.getToken()).toBe('access');
      expect(service.isLoggedIn()).toBeTrue();
      expect(service.getRememberMe()).toBeTrue();
    });

    it('keeps the admin signed out when the code is wrong', () => {
      let error: any;
      service
        .verifyTwoFactor({ twoFactorToken: 't', method: 'Email', code: '000000' })
        .subscribe({ error: (e) => (error = e) });

      http
        .expectOne((r) => r.url.endsWith('/api/auth/2fa/verify'))
        .flush({ success: false, message: 'Invalid code' }, { status: 401, statusText: 'Unauthorized' });

      expect(error?.status).toBe(401);
      expect(service.getToken()).toBeNull();
      expect(service.isLoggedIn()).toBeFalse();
    });

    it('sends only the challenge token when asking for an email code', () => {
      service.sendTwoFactorCode('challenge-token').subscribe();
      const req = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/auth/2fa/send-code'));
      expect(req.request.body).toEqual({ twoFactorToken: 'challenge-token' });
      req.flush({ success: true });
    });

    it('treats send-code and verify as signed-out endpoints', () => {
      expect(service.isAnonymousAuthUrl(`${environment.apiBaseUrl}/api/auth/2fa/send-code`)).toBeTrue();
      expect(service.isAnonymousAuthUrl(`${environment.apiBaseUrl}/api/auth/2fa/verify`)).toBeTrue();
      expect(service.isAnonymousAuthUrl(`${environment.apiBaseUrl}/api/auth/2fa/status`)).toBeFalse();
    });
  });
});
