import { Injectable, inject } from '@angular/core';
import {
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpRequest,
  HttpErrorResponse,
} from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { LoginService } from '../pages/dashboards/dashboard3/services/login/login.service';
import { safeReturnUrl } from './return-url.util';
import { isSessionClosedError, sessionEndReason } from './session-end.util';
import { CoreService } from '../services/core.service';
import { SessionEndingState } from './session-ending.state';

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  private readonly sessionEnding = inject(SessionEndingState);

  constructor(
    private loginService: LoginService,
    private router: Router,
    private coreService: CoreService
  ) {}

  intercept(
    req: HttpRequest<unknown>,
    next: HttpHandler
  ): Observable<HttpEvent<unknown>> {
    const sentToken = this.loginService.getToken();
    const authReq = this.addAuthorizationHeader(req);

    return next.handle(authReq).pipe(
      catchError((error: HttpErrorResponse) => {
        if (
          error.status !== 401 ||
          this.loginService.isRefreshRequestUrl(req.url) ||
          this.loginService.isLogoutRequestUrl(req.url) ||
          this.loginService.isAnonymousAuthUrl(req.url)
        ) {
          return throwError(() => error);
        }

        // The token changed while this request was out (a parallel refresh finished,
        // or another tab refreshed): just retry with the current one.
        const currentToken = this.loginService.getToken();
        if (currentToken && currentToken !== sentToken) {
          return this.retry(req, next);
        }

        // The server closed this session (new sign-in elsewhere, password changed,
        // signed out): a refresh would be refused too, so end it now (TAS-2657).
        if (isSessionClosedError(error) || !this.loginService.hasValidRefreshToken()) {
          return this.logoutAndRedirect(error);
        }

        // Parallel 401s share one refresh call (see LoginService.refreshToken).
        return this.loginService.refreshToken().pipe(
          catchError((refreshError) => this.onRefreshFailed(refreshError)),
          switchMap(() => this.retry(req, next))
        );
      })
    );
  }

  // Resend with the new token. A second 401 means the new token is rejected too
  // (e.g. the session was revoked), so end the session instead of refreshing again.
  // Any other error goes to the caller as-is — it isn't a sign-in problem.
  private retry(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    return next.handle(this.addAuthorizationHeader(req)).pipe(
      catchError((error: HttpErrorResponse) =>
        error.status === 401 ? this.logoutAndRedirect(error) : throwError(() => error)
      )
    );
  }

  // The refresh endpoint refused the token → the session is over. A network error
  // or a server error says nothing about the session, so keep it and just fail.
  private onRefreshFailed(error: unknown): Observable<never> {
    if (error instanceof HttpErrorResponse && (error.status === 0 || error.status >= 500)) {
      return throwError(() => error);
    }
    return this.logoutAndRedirect(error);
  }

  private addAuthorizationHeader(req: HttpRequest<unknown>): HttpRequest<unknown> {
    const token = this.loginService.getToken();
    const lang = this.coreService.getLanguage() || 'en';

    const headers: Record<string, string> = {
      'Accept-Language': lang,
    };

    if (token && !this.loginService.isAnonymousAuthUrl(req.url)) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    return req.clone({ setHeaders: headers });
  }

  private logoutAndRedirect(error: unknown): Observable<never> {
    // The login page's banner says why; the page that made this request still gets the
    // error, but must not toast it (raw "Invalid refresh token." on top) — BUG-4325.
    this.sessionEnding.begin();
    // Several requests can fail together: log out and redirect once.
    if (this.loginService.isLoggedIn()) {
      // The server already refused this session — nothing left to revoke there.
      this.loginService.logout({ revokeOnServer: false });
      const lang = this.coreService.getLanguage() === 'en' ? 'en' : 'ar';
      // Keep the current page so the admin lands back on it after signing in again,
      // and say why they were signed out (BUG-3003).
      const returnUrl = safeReturnUrl(this.router.url);
      const reason = sessionEndReason(error);
      this.router.navigate(['/', lang, 'd3', 'login'], {
        queryParams: returnUrl ? { returnUrl, reason } : { reason },
      });
    }
    return throwError(() => error);
  }
}
