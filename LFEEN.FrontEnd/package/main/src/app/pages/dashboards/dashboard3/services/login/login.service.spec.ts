import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { LoginService } from './login.service';
import { LoginResponse, LoginResult, TwoFactorChallenge, isTwoFactorChallenge } from '../../interfaces/login.model';
import { environment } from 'src/environments/environment';
import { ADMIN_SEARCH_RECENT_KEY } from '../../interfaces/admin-search.model';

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

  describe('"remember me" off ends the session with the browser (BUG-3176)', () => {
    const cookieSet = () => document.cookie.includes('lfeen_admin_session=');
    // What a closed-and-reopened browser looks like: localStorage kept, session cookie gone.
    const closeBrowser = () => (document.cookie = 'lfeen_admin_session=; path=/; max-age=0');
    const reopen = () => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
      service = TestBed.inject(LoginService);
      http = TestBed.inject(HttpTestingController);
    };
    const signIn = (rememberMe: boolean) => {
      service.login({ email: 'admin@example.com', password: 'secret' }, rememberMe).subscribe();
      loginReq().flush(response);
    };

    afterEach(() => closeBrowser());

    it('keeps the session across a reload while the browser stays open', () => {
      signIn(false);
      expect(cookieSet()).toBeTrue();

      reopen();
      expect(service.isLoggedIn()).toBeTrue();
      expect(service.getToken()).toBe('access');
    });

    it('drops the stored session once the browser was closed', () => {
      signIn(false);
      closeBrowser();

      reopen();
      expect(service.isLoggedIn()).toBeFalse();
      expect(service.getToken()).toBeNull();
      expect(service.getRefreshToken()).toBeNull();
      expect(service.getUser()).toBeNull();
    });

    it('keeps a remembered session after the browser was closed', () => {
      signIn(true);
      expect(cookieSet()).toBeFalse();
      closeBrowser();

      reopen();
      expect(service.isLoggedIn()).toBeTrue();
      expect(service.getRememberMe()).toBeTrue();
    });

    it('binds a session stored before this check instead of signing the admin out', () => {
      signIn(false);
      localStorage.removeItem('auth_browser_session');
      closeBrowser();

      reopen();
      expect(service.isLoggedIn()).toBeTrue();
      expect(cookieSet()).toBeTrue();
    });

    it('clears the session cookie on logout', () => {
      signIn(false);
      service.logout({ revokeOnServer: false });
      expect(cookieSet()).toBeFalse();
      expect(localStorage.getItem('auth_browser_session')).toBeNull();
    });
  });

  it('forgets the global search\'s recent searches on logout (BUG-3735)', () => {
    sessionStorage.setItem(ADMIN_SEARCH_RECENT_KEY, JSON.stringify(['0501234567', 'محمد أحمد']));
    service.logout({ revokeOnServer: false });
    expect(sessionStorage.getItem(ADMIN_SEARCH_RECENT_KEY)).toBeNull();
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

  describe('sign-out in another tab (BUG-3173)', () => {
    let signedOutElsewhere: number;

    beforeEach(() => {
      service.login({ email: 'admin@example.com', password: 'secret' }).subscribe();
      loginReq().flush(response);
      signedOutElsewhere = 0;
      service.signedOutElsewhere$.subscribe(() => signedOutElsewhere++);
    });

    // What the other tab's logout() leaves in the shared storage, and the event this tab gets.
    const otherTabSignedOut = (key: string | null = 'auth_token') => {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: null, storageArea: localStorage }));
    };

    it('signs this tab out and clears what it shows', () => {
      otherTabSignedOut();

      expect(service.isLoggedIn()).toBeFalse();
      expect(service.getUser()).toBeNull();
      expect(service.getPermissions()).toEqual([]);
      expect(signedOutElsewhere).toBe(1);
      // The other tab already revoked the session on the server.
      http.expectNone((r) => r.url.endsWith('/api/auth/logout'));
    });

    it('also reacts when the whole storage was cleared', () => {
      otherTabSignedOut(null);
      expect(service.isLoggedIn()).toBeFalse();
      expect(signedOutElsewhere).toBe(1);
    });

    it('keeps the session when another tab only refreshed the token', () => {
      localStorage.setItem('auth_token', 'access-new');
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'auth_token', oldValue: 'access', newValue: 'access-new', storageArea: localStorage })
      );

      expect(service.isLoggedIn()).toBeTrue();
      expect(signedOutElsewhere).toBe(0);
    });

    it('ignores other keys while the token is still stored', () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'auth_user', newValue: null, storageArea: localStorage }));
      expect(service.isLoggedIn()).toBeTrue();
      expect(signedOutElsewhere).toBe(0);
    });

    it('signs out only once for several events', () => {
      otherTabSignedOut();
      otherTabSignedOut(null);
      expect(signedOutElsewhere).toBe(1);
    });
  });

  describe('refresh shared by several tabs (BUG-3190)', () => {
    const refreshReq = () => http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/api/auth/refresh-token'));
    const refused = (errorCode: string) => ({
      body: { success: false, message: 'refused', errorCode },
      init: { status: 401, statusText: 'Unauthorized' },
    });

    // A stored session whose access token ran out — without starting the refresh timer.
    const seedSession = (refreshToken: string) => {
      localStorage.setItem('auth_token', 'access-old');
      localStorage.setItem('auth_refresh_token', refreshToken);
      localStorage.setItem('auth_token_expires_at', new Date(Date.now() - 60_000).toISOString());
      localStorage.setItem('auth_refresh_token_expires_at', new Date(Date.now() + 86_400_000).toISOString());
      localStorage.setItem('auth_user', JSON.stringify({ userId: 'admin-1' }));
    };

    // What the winning tab writes after its refresh.
    const otherTabRefreshed = () => {
      localStorage.setItem('auth_token', 'access-new');
      localStorage.setItem('auth_refresh_token', 'refresh-new');
      localStorage.setItem('auth_token_expires_at', new Date(Date.now() + 3_600_000).toISOString());
    };

    describe('without Web Locks', () => {
      beforeEach(() => {
        // Locks run the refresh as a browser task, out of fakeAsync's reach.
        spyOnProperty(Object.getPrototypeOf(navigator), 'locks', 'get').and.returnValue(undefined);
      });

      it('uses the tokens another tab stored when its own refresh is refused', fakeAsync(() => {
        seedSession('refresh-old');
        let completed = false;
        let error: unknown;
        service.refreshToken().subscribe({ complete: () => (completed = true), error: (e) => (error = e) });

        const req = refreshReq();
        expect(req.request.body).toEqual({ refreshToken: 'refresh-old' });
        otherTabRefreshed();
        const { body, init } = refused('REFRESH_TOKEN_INVALID');
        req.flush(body, init);
        flushMicrotasks();

        expect(error).toBeUndefined();
        expect(completed).toBeTrue();
        expect(service.getToken()).toBe('access-new');
        expect(service.getRefreshToken()).toBe('refresh-new');
        expect(service.isLoggedIn()).toBeTrue();
        service.logout({ revokeOnServer: false });
      }));

      it('waits briefly for the other tab when its tokens land after the refusal', fakeAsync(() => {
        seedSession('refresh-old');
        let completed = false;
        let error: unknown;
        service.refreshToken().subscribe({ complete: () => (completed = true), error: (e) => (error = e) });

        const { body, init } = refused('REFRESH_TOKEN_INVALID');
        refreshReq().flush(body, init);
        tick(500);
        expect(completed).toBeFalse();

        otherTabRefreshed();
        window.dispatchEvent(new StorageEvent('storage', { key: 'auth_refresh_token' }));
        flushMicrotasks();

        expect(error).toBeUndefined();
        expect(completed).toBeTrue();
        service.logout({ revokeOnServer: false });
      }));

      it('fails when no tab renewed the session', fakeAsync(() => {
        seedSession('refresh-old');
        let error: any;
        service.refreshToken().subscribe({ error: (e) => (error = e) });

        const { body, init } = refused('REFRESH_TOKEN_INVALID');
        refreshReq().flush(body, init);
        tick(1999);
        expect(error).toBeUndefined();
        tick(1);

        expect(error?.status).toBe(401);
      }));

      it('fails at once when the server closed the session', fakeAsync(() => {
        seedSession('refresh-old');
        let error: any;
        service.refreshToken().subscribe({ error: (e) => (error = e) });

        const { body, init } = refused('SESSION_REVOKED');
        refreshReq().flush(body, init);
        flushMicrotasks();

        expect(error?.error?.errorCode).toBe('SESSION_REVOKED');
      }));
    });

    it('skips the call when another tab refreshed while this one waited for the lock', async () => {
      if (!navigator.locks) {
        pending('Web Locks are not available in this browser');
        return;
      }
      seedSession('refresh-old');

      // Another tab holds the lock while it refreshes.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let lockTaken!: () => void;
      const taken = new Promise<void>((resolve) => (lockTaken = resolve));
      const otherTab = navigator.locks.request('lfeen-admin-refresh', () => {
        lockTaken();
        return held;
      });
      await taken;

      const done = new Promise<void>((resolve, reject) =>
        service.refreshToken().subscribe({ complete: resolve, error: reject })
      );
      otherTabRefreshed();
      release();
      await otherTab;
      await done;

      http.expectNone((r) => r.url.endsWith('/api/auth/refresh-token'));
      expect(service.getRefreshToken()).toBe('refresh-new');
      service.logout({ revokeOnServer: false });
    });
  });
});
