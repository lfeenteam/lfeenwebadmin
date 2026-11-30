import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { CoreService } from 'src/app/services/core.service';
import { Observable, Subject, throwError } from 'rxjs';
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

  private coreService = inject(CoreService);
  private refreshTimeout: any;

  // The refresh call in progress, shared by everyone who needs a new token meanwhile.
  // The backend rotates the refresh token, so a second call with the same one would
  // be rejected — parallel 401s must wait on this one instead of starting their own.
  private refreshInFlight$: Observable<LoginResponse> | null = null;

  // Bumped on every logout, so a refresh that was already out when the admin signed
  // out can't write its tokens back into storage when it comes back.
  private sessionEpoch = 0;

  loading = signal<boolean>(false);
  isLoggedIn = signal<boolean>(this.checkAuthentication());
  
  // Signals الجديدة لإدارة الحالة في الذاكرة
  currentUser = signal<any>(this.getStoredUser());
  permissions = signal<string[]>(this.getStoredPermissions());
  sidebar = signal<any[]>(this.getStoredSidebar());

  // Fires at the start of logout(), while the JWT is still stored, so per-admin
  // state (e.g. the notifications hub) can shut down before credentials are cleared.
  private readonly loggingOutSubject = new Subject<void>();
  readonly loggingOut$ = this.loggingOutSubject.asObservable();

  constructor(private http: HttpClient) {
    if (this.isLoggedIn()) {
      this.scheduleTokenRefresh();
    }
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

  refreshToken(): Observable<LoginResponse> {
    if (this.refreshInFlight$) return this.refreshInFlight$;

    const refreshToken = this.getRefreshToken();
    if (!refreshToken) {
      return throwError(() => new Error('No refresh token available'));
    }

    const epoch = this.sessionEpoch;
    const inFlight$: Observable<LoginResponse> = this.http.post<LoginResponse>(this.refreshUrl, { refreshToken }).pipe(
      tap((response) => {
        if (epoch === this.sessionEpoch) this.handleAuthentication(response);
      }),
      finalize(() => {
        if (this.refreshInFlight$ === inFlight$) this.refreshInFlight$ = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    );
    this.refreshInFlight$ = inFlight$;
    return inFlight$;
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
    localStorage.removeItem(this.tokenKey);
    localStorage.removeItem(this.refreshTokenKey);
    localStorage.removeItem(this.tokenExpiresKey);
    localStorage.removeItem(this.refreshTokenExpiresKey);
    localStorage.removeItem(this.rememberMeKey);
    localStorage.removeItem(this.userKey);
    localStorage.removeItem(this.sidebarKey);
    localStorage.removeItem(this.sidebarLangKey);
    localStorage.removeItem(this.permissionsKey);

    // بقايا الجلسات القديمة اللي كانت بتتخزن في sessionStorage
    sessionStorage.removeItem(this.userKey);
    sessionStorage.removeItem(this.sidebarKey);
    sessionStorage.removeItem(this.permissionsKey);

    // تحديث Signals
    this.currentUser.set(null);
    this.permissions.set([]);
    this.sidebar.set([]);
    this.isLoggedIn.set(false);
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
