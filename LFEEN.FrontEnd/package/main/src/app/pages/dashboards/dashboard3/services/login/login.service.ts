import { DestroyRef, Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { CoreService } from 'src/app/services/core.service';
import { authErrorCode } from 'src/app/guards/session-end.util';
import { Observable, Subject, defer, firstValueFrom, throwError } from 'rxjs';
import { finalize, shareReplay, tap } from 'rxjs/operators';
import { signal } from '@angular/core';
import {
  LoginRequest,
  LoginResponse,
  LoginResult,
  SidebarItem,
  TwoFactorVerifyRequest,
  isTwoFactorChallenge,
} from '../../interfaces/login.model';
import { TwoFactorMessageResponse } from '../../interfaces/two-factor.model';
import { ADMIN_SEARCH_RECENT_KEY } from '../../interfaces/admin-search.model';
import { environment } from 'src/environments/environment';

@Injectable({
  providedIn: 'root'
})
export class LoginService {
  private apiUrl = `${environment.apiBaseUrl}/api/auth/Login`;
  private refreshUrl = `${environment.apiBaseUrl}/api/auth/refresh-token`;
  private logoutUrl = `${environment.apiBaseUrl}/api/auth/logout`;
  private changePasswordUrl = `${environment.apiBaseUrl}/api/auth/change-password`;
  private forgotPasswordUrl = `${environment.apiBaseUrl}/api/auth/forgot-password`;
  private resetPasswordUrl = `${environment.apiBaseUrl}/api/auth/reset-password`;
  private sidebarUrl = `${environment.apiBaseUrl}/api/auth/sidebar`;
  // Second sign-in step (TAS-2362): called before there is a session, with the challenge token.
  private twoFactorSendCodeUrl = `${environment.apiBaseUrl}/api/auth/2fa/send-code`;
  private twoFactorVerifyUrl = `${environment.apiBaseUrl}/api/auth/2fa/verify`;
  private tokenKey = 'auth_token';
  private refreshTokenKey = 'auth_refresh_token';
  private tokenExpiresKey = 'auth_token_expires_at';
  private refreshTokenExpiresKey = 'auth_refresh_token_expires_at';
  private userKey = 'auth_user';
  private rememberMeKey = 'auth_remember_me';
  private sidebarKey = 'auth_sidebar';
  // The language the stored sidebar was fetched in — its titles come translated by the server.
  private sidebarLangKey = 'auth_sidebar_lang';
  private permissionsKey = 'auth_permissions';
  // Set when the admin signed in without "remember me": the session must end when the
  // browser closes (BUG-3176). Tokens stay in localStorage so every tab shares them
  // (BUG-3190); the browser's lifetime is tracked by SESSION_COOKIE instead.
  private browserSessionKey = 'auth_browser_session';

  // A session cookie (no Expires): every tab sees it and the browser drops it when it
  // closes. Stored tokens without it belong to a browser run that has ended.
  private static readonly SESSION_COOKIE = 'lfeen_admin_session';

  private coreService = inject(CoreService);
  private refreshTimeout: any;

  // The refresh call in progress, shared by everyone who needs a new token meanwhile.
  // The backend rotates the refresh token, so a second call with the same one would
  // be rejected — parallel 401s must wait on this one instead of starting their own.
  // Within one tab only: other tabs are kept in line by REFRESH_LOCK (BUG-3190).
  private refreshInFlight$: Observable<void> | null = null;

  // All tabs share the stored tokens, so only one of them may refresh at a time —
  // the others then find the new tokens in storage and use them (BUG-3190).
  private static readonly REFRESH_LOCK = 'lfeen-admin-refresh';
  // Without Web Locks, how long a refused refresh waits for another tab's new tokens
  // to land in storage before the session is treated as over.
  private static readonly REFRESH_ELSEWHERE_WAIT_MS = 2000;

  // Bumped on every logout, so a refresh that was already out when the admin signed
  // out can't write its tokens back into storage when it comes back.
  private sessionEpoch = 0;

  loading = signal<boolean>(false);
  // Must run before isLoggedIn and the stored user/sidebar/permissions are read below.
  private readonly browserSessionChecked = this.endSessionIfBrowserClosed();
  isLoggedIn = signal<boolean>(this.checkAuthentication());
  
  // Signals الجديدة لإدارة الحالة في الذاكرة
  currentUser = signal<any>(this.getStoredUser());
  permissions = signal<string[]>(this.getStoredPermissions());
  sidebar = signal<any[]>(this.getStoredSidebar());

  // Fires at the start of logout(), while the JWT is still stored, so per-admin
  // state (e.g. the notifications hub) can shut down before credentials are cleared.
  private readonly loggingOutSubject = new Subject<void>();
  readonly loggingOut$ = this.loggingOutSubject.asObservable();

  // Fires after this tab has signed out because another tab did (BUG-3173): the
  // session is already cleared here, the subscriber only has to leave the page.
  private readonly signedOutElsewhereSubject = new Subject<void>();
  readonly signedOutElsewhere$ = this.signedOutElsewhereSubject.asObservable();

  constructor(private http: HttpClient) {
    if (this.isLoggedIn()) {
      this.scheduleTokenRefresh();
    }
    this.watchSignOutInOtherTabs();
  }

  /**
   * All tabs share the stored session, so when one signs out (the button, a 401, an
   * expired session) the others must too — not keep showing customer data until the
   * next navigation (BUG-3173). `storage` fires in every other tab of this origin.
   * A refresh only ever overwrites auth_token, so a rotated token never matches here.
   */
  private watchSignOutInOtherTabs(): void {
    if (typeof window === 'undefined') return;

    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== null && event.storageArea !== localStorage) return;
      // key null: the whole storage was cleared.
      if (event.key !== null && event.key !== this.tokenKey) return;
      if (!this.isLoggedIn() || this.getToken()) return;

      // The other tab already revoked the session on the server.
      this.logout({ revokeOnServer: false });
      this.signedOutElsewhereSubject.next();
    };
    window.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', onStorage));
  }

  /**
   * Signs in, or — when the account has 2FA on — returns the challenge without storing
   * anything: the session starts only once verifyTwoFactor() succeeds (TAS-2362).
   */
  login(credentials: LoginRequest, rememberMe: boolean = false): Observable<LoginResult> {
    this.loading.set(true);
    // This app is always the web channel: the server then keeps a single web session
    // (a new login here ends the admin's other web sessions) — TAS-2642.
    const body: LoginRequest = { email: credentials.email, password: credentials.password, channel: 'web' };
    return this.http.post<LoginResult>(this.apiUrl, body).pipe(
      tap((response) => {
        if (isTwoFactorChallenge(response)) return;
        this.setRememberMe(rememberMe);
        this.handleAuthentication(response);
      })
    );
  }

  /** Emails a sign-in code for the challenge (Email method only). */
  sendTwoFactorCode(twoFactorToken: string): Observable<TwoFactorMessageResponse> {
    return this.http.post<TwoFactorMessageResponse>(this.twoFactorSendCodeUrl, { twoFactorToken });
  }

  /** Finishes a 2FA sign-in: the response is a normal login and starts the session. */
  verifyTwoFactor(request: TwoFactorVerifyRequest, rememberMe: boolean = false): Observable<LoginResponse> {
    return this.http.post<LoginResponse>(this.twoFactorVerifyUrl, request).pipe(
      tap((response) => {
        this.setRememberMe(rememberMe);
        this.handleAuthentication(response);
      })
    );
  }

  /**
   * Gets a new access token. Completes once storage holds a fresh session — from
   * this tab's own refresh call or from another tab's (BUG-3190) — and fails only
   * when the session really can't be renewed.
   */
  refreshToken(): Observable<void> {
    if (this.refreshInFlight$) return this.refreshInFlight$;

    const sentRefreshToken = this.getRefreshToken();
    if (!sentRefreshToken) {
      return throwError(() => new Error('No refresh token available'));
    }

    const epoch = this.sessionEpoch;
    const inFlight$: Observable<void> = defer(() =>
      this.withRefreshLock(() => this.runRefresh(sentRefreshToken, epoch))
    ).pipe(
      finalize(() => {
        if (this.refreshInFlight$ === inFlight$) this.refreshInFlight$ = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    );
    this.refreshInFlight$ = inFlight$;
    return inFlight$;
  }

  private async runRefresh(sentRefreshToken: string, epoch: number): Promise<void> {
    // Another tab refreshed while this one waited for the lock: its tokens are ours too.
    if (this.refreshedElsewhere(sentRefreshToken)) {
      this.adoptStoredSession(epoch);
      return;
    }

    try {
      const response = await firstValueFrom(
        this.http.post<LoginResponse>(this.refreshUrl, { refreshToken: sentRefreshToken })
      );
      if (epoch === this.sessionEpoch) this.handleAuthentication(response);
    } catch (error) {
      // The server rotates the refresh token, so a token another tab has just used is
      // refused. If that tab's new tokens are (or soon are) in storage, the session is
      // fine — don't clear it, that would sign every tab out.
      if (this.isRotatedTokenError(error) && (await this.waitForRefreshElsewhere(sentRefreshToken))) {
        this.adoptStoredSession(epoch);
        return;
      }
      throw error;
    }
  }

  // Runs the refresh with the cross-tab lock held, so the next tab in line sees the
  // new tokens before it decides to call the server. Browsers without Web Locks run
  // it as-is and rely on waitForRefreshElsewhere instead.
  private withRefreshLock(task: () => Promise<void>): Promise<void> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (!locks?.request) return task();
    return locks.request(LoginService.REFRESH_LOCK, task);
  }

  private refreshedElsewhere(sentRefreshToken: string): boolean {
    const current = this.getRefreshToken();
    return !!current && current !== sentRefreshToken && this.hasValidRefreshToken();
  }

  // A plain "this refresh token isn't valid" — the answer a rotated token gets. Codes
  // that close the session (new sign-in, password changed, inactive…) aren't it.
  private isRotatedTokenError(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) return false;
    const code = authErrorCode(error);
    return code === null || code === 'REFRESH_TOKEN_INVALID';
  }

  private waitForRefreshElsewhere(sentRefreshToken: string): Promise<boolean> {
    if (this.refreshedElsewhere(sentRefreshToken)) return Promise.resolve(true);
    if (typeof window === 'undefined') return Promise.resolve(false);

    return new Promise((resolve) => {
      const finish = (refreshed: boolean) => {
        clearTimeout(timer);
        window.removeEventListener('storage', onStorage);
        resolve(refreshed);
      };
      // Fired in this tab when another tab writes localStorage.
      const onStorage = () => {
        if (this.refreshedElsewhere(sentRefreshToken)) finish(true);
      };
      window.addEventListener('storage', onStorage);
      const timer = setTimeout(
        () => finish(this.refreshedElsewhere(sentRefreshToken)),
        LoginService.REFRESH_ELSEWHERE_WAIT_MS
      );
    });
  }

  // Another tab stored a new session: load it into this tab's state.
  private adoptStoredSession(epoch: number): void {
    if (epoch !== this.sessionEpoch) return;
    this.currentUser.set(this.getStoredUser());
    this.permissions.set(this.getStoredPermissions());
    this.sidebar.set(this.getStoredSidebar());
    this.isLoggedIn.set(true);
    this.scheduleTokenRefresh();
  }

  /**
   * Same sidebar as the login response, translated per Accept-Language. Uses the
   * access token only, so a language switch doesn't rotate the refresh token.
   */
  reloadSidebar(): Observable<SidebarItem[]> {
    return this.http.get<SidebarItem[]>(this.sidebarUrl).pipe(
      tap((sidebar) => this.storeSidebar(sidebar))
    );
  }

  /** null for sessions saved before the language was stored — treated as stale. */
  getSidebarLanguage(): string | null {
    return localStorage.getItem(this.sidebarLangKey);
  }

  private storeSidebar(sidebar: SidebarItem[]): void {
    localStorage.setItem(this.sidebarKey, JSON.stringify(sidebar));
    // The request went out with the current language as Accept-Language (AuthInterceptor).
    localStorage.setItem(this.sidebarLangKey, this.coreService.getLanguage());
    this.sidebar.set(sidebar);
  }

  setToken(response: LoginResponse): void {
    this.handleAuthentication(response);
  }

  changePassword(currentPassword: string, newPassword: string): Observable<any> {
    return this.http.post(this.changePasswordUrl, { currentPassword, newPassword });
  }

  // Always succeeds for a well-formed email, whether or not the account exists.
  forgotPassword(email: string): Observable<any> {
    return this.http.post(this.forgotPasswordUrl, { email });
  }

  resetPassword(email: string, token: string, newPassword: string): Observable<any> {
    return this.http.post(this.resetPasswordUrl, { email, token, newPassword });
  }

  /**
   * Endpoints for signed-out users: must never carry a (possibly stale) bearer token, and
   * their 401s (e.g. a wrong 2FA code) are answers for the form, not an ended session.
   */
  isAnonymousAuthUrl(url: string): boolean {
    return [this.forgotPasswordUrl, this.resetPasswordUrl, this.twoFactorSendCodeUrl, this.twoFactorVerifyUrl]
      .some((anonymousUrl) => url.startsWith(anonymousUrl));
  }

  private setRememberMe(value: boolean): void {
    localStorage.setItem(this.rememberMeKey, value.toString());
    if (value) {
      localStorage.removeItem(this.browserSessionKey);
      this.removeSessionCookie();
    } else {
      this.bindSessionToBrowser();
    }
  }

  private bindSessionToBrowser(): void {
    localStorage.setItem(this.browserSessionKey, 'true');
    const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LoginService.SESSION_COOKIE}=1; path=/; SameSite=Strict${secure}`;
  }

  private removeSessionCookie(): void {
    document.cookie = `${LoginService.SESSION_COOKIE}=; path=/; max-age=0; SameSite=Strict`;
  }

  private hasSessionCookie(): boolean {
    return document.cookie.split(';').some((c) => c.trim().startsWith(`${LoginService.SESSION_COOKIE}=`));
  }

  /**
   * "Remember me" was left off and the browser has been closed since (the session cookie
   * is gone): the session ends here, like the admin expected on a shared device (BUG-3176).
   * Only the local copy is dropped — the server keeps one web session per admin, so the
   * next sign-in ends it there.
   */
  private endSessionIfBrowserClosed(): boolean {
    if (localStorage.getItem(this.rememberMeKey) !== 'false') return false;
    if (!localStorage.getItem(this.tokenKey) && !localStorage.getItem(this.refreshTokenKey)) return false;
    if (this.hasSessionCookie()) return false;

    // Signed in before this check existed, with the browser still open: bind it now
    // instead of signing the admin out under their feet.
    if (localStorage.getItem(this.browserSessionKey) !== 'true') {
      this.bindSessionToBrowser();
      return false;
    }

    this.clearStoredSession();
    return true;
  }

  getRememberMe(): boolean {
    return localStorage.getItem(this.rememberMeKey) === 'true';
  }

  scheduleTokenRefresh(): void {
    if (this.refreshTimeout) {
      clearTimeout(this.refreshTimeout);
    }

    const expiry = this.getAccessTokenExpiry();
    if (!expiry) return;

    const now = Date.now();
    const expiresAt = expiry.getTime();
    // Refresh 10 seconds before expiry
    const delay = expiresAt - now - 10000;

    if (delay > 0) {
      this.refreshTimeout = setTimeout(() => {
        this.refreshToken().subscribe({ error: () => undefined });
      }, delay);
    } else if (this.hasValidRefreshToken()) {
      // If already expired or within 10s, refresh immediately
      this.refreshToken().subscribe({ error: () => undefined });
    }
  }

  getToken(): string | null {
    return localStorage.getItem(this.tokenKey);
  }

  getRefreshToken(): string | null {
    return localStorage.getItem(this.refreshTokenKey);
  }

  getAccessTokenExpiry(): Date | null {
    const expires = localStorage.getItem(this.tokenExpiresKey);
    return expires ? new Date(expires) : null;
  }

  getRefreshTokenExpiry(): Date | null {
    const expires = localStorage.getItem(this.refreshTokenExpiresKey);
    return expires ? new Date(expires) : null;
  }

  getUser(): any {
    return this.currentUser();
  }

  getSidebar(): any[] {
    return this.sidebar();
  }

  getPermissions(): string[] {
    return this.permissions();
  }

  private getStoredUser(): any {
    const user = this.readSessionData(this.userKey);
    return user ? JSON.parse(user) : null;
  }

  private getStoredSidebar(): any[] {
    const sidebar = this.readSessionData(this.sidebarKey);
    return sidebar ? JSON.parse(sidebar) : [];
  }

  private getStoredPermissions(): string[] {
    const permissions = this.readSessionData(this.permissionsKey);
    return permissions ? JSON.parse(permissions) : [];
  }

  // User, sidebar and permissions live in localStorage next to the tokens, so a new tab
  // gets the whole session. Older sessions kept them in sessionStorage: move them over once.
  private readSessionData(key: string): string | null {
    const value = localStorage.getItem(key);
    if (value !== null) return value;

    const legacy = sessionStorage.getItem(key);
    if (legacy !== null) {
      localStorage.setItem(key, legacy);
      sessionStorage.removeItem(key);
    }
    return legacy;
  }

  isAuthenticated(): boolean {
    return !!this.getToken() && !this.isAccessTokenExpired();
  }

  hasValidRefreshToken(): boolean {
    const refreshToken = this.getRefreshToken();
    const refreshExpiry = this.getRefreshTokenExpiry();
    return !!refreshToken && !!refreshExpiry && refreshExpiry.getTime() > Date.now();
  }

  isAccessTokenExpired(): boolean {
    const expiry = this.getAccessTokenExpiry();
    return !expiry || expiry.getTime() <= Date.now();
  }

  isRefreshRequestUrl(url: string): boolean {
    return url.includes(this.refreshUrl);
  }

  isLogoutRequestUrl(url: string): boolean {
    return url.includes(this.logoutUrl);
  }

  /**
   * Ends the session here and, unless told otherwise, on the server too: the
   * server revokes the session the current token belongs to (its refresh token
   * and every access token from it). Pass revokeOnServer: false when the server
   * has already rejected the session (a failed refresh, a second 401) — there's
   * nothing left to revoke and the call would only come back 401.
   */
  logout(options: { revokeOnServer?: boolean } = {}): void {
    const { revokeOnServer = true } = options;
    const token = this.getToken();

    this.loggingOutSubject.next();
    this.sessionEpoch++;
    this.refreshInFlight$ = null;
    if (this.refreshTimeout) {
      clearTimeout(this.refreshTimeout);
    }

    // Fire and forget: signing out must not wait on the network or fail with it.
    // The token goes in the header explicitly since storage is cleared right below.
    if (revokeOnServer && token) {
      this.http
        .post(this.logoutUrl, {}, { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) })
        .subscribe({ error: () => undefined });
    }
    this.clearStoredSession();

    // تحديث Signals
    this.currentUser.set(null);
    this.permissions.set([]);
    this.sidebar.set([]);
    this.isLoggedIn.set(false);
  }

  private clearStoredSession(): void {
    localStorage.removeItem(this.tokenKey);
    localStorage.removeItem(this.refreshTokenKey);
    localStorage.removeItem(this.tokenExpiresKey);
    localStorage.removeItem(this.refreshTokenExpiresKey);
    localStorage.removeItem(this.rememberMeKey);
    localStorage.removeItem(this.browserSessionKey);
    localStorage.removeItem(this.userKey);
    localStorage.removeItem(this.sidebarKey);
    localStorage.removeItem(this.sidebarLangKey);
    localStorage.removeItem(this.permissionsKey);
    this.removeSessionCookie();

    // بقايا الجلسات القديمة اللي كانت بتتخزن في sessionStorage
    sessionStorage.removeItem(this.userKey);
    sessionStorage.removeItem(this.sidebarKey);
    sessionStorage.removeItem(this.permissionsKey);

    // The previous admin's recent searches (phones, names). AdminSearchService also clears
    // them on loggingOut$; this covers a logout before that service was ever created (BUG-3735).
    sessionStorage.removeItem(ADMIN_SEARCH_RECENT_KEY);
  }

  private handleAuthentication(response: LoginResponse): void {
    localStorage.setItem(this.tokenKey, response.accessToken);
    localStorage.setItem(this.refreshTokenKey, response.refreshToken);
    localStorage.setItem(this.tokenExpiresKey, response.accessTokenExpiresAt);
    localStorage.setItem(this.refreshTokenExpiresKey, response.refreshTokenExpiresAt);
    
    // مع التوكن في localStorage علشان أي تبويب جديد ياخد الجلسة كاملة
    this.storeSidebar(response.sidebar);
    localStorage.setItem(this.permissionsKey, JSON.stringify(response.permissions));
    const userData = {
      userId: response.userId,
      fullName: response.fullName || (response as any).userName,
      email: response.email,
      phoneNumber: response.phoneNumber || null,
      roles: response.roles,
    };
    localStorage.setItem(this.userKey, JSON.stringify(userData));

    // تحديث Signals للواجهة
    this.permissions.set(response.permissions);
    this.currentUser.set(userData);

    this.isLoggedIn.set(true);
    this.scheduleTokenRefresh();
  }

  private checkAuthentication(): boolean {
    return (!!this.getToken() && !this.isAccessTokenExpired()) || this.hasValidRefreshToken();
  }
}
