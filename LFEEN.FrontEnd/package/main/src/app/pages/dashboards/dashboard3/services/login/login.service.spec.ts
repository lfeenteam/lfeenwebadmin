import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { LoginService } from './login.service';
import { LoginResponse } from '../../interfaces/login.model';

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
});
