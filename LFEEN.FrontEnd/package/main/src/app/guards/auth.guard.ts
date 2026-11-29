import { inject } from '@angular/core';
import {
  Router,
  CanActivateFn,
  ActivatedRouteSnapshot,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { LoginService } from '../pages/dashboards/dashboard3/services/login/login.service';
import { safeReturnUrl, withLang } from './return-url.util';
import { SessionEndReason, sessionEndReason } from './session-end.util';
import { SidebarService } from '../pages/dashboards/dashboard3/services/sidebar.service';

export const authGuard: CanActivateFn = (
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot
) => {
  const loginService = inject(LoginService);
  const router = inject(Router);

  const urlSegments = state.url.split('/');
  const lang = urlSegments[1] || 'en';
  const returnUrl = safeReturnUrl(state.url);
  // `reason` tells the login page why the admin is there (BUG-3003); none when they
  // simply weren't signed in.
  const loginUrl = (reason?: SessionEndReason) =>
    router.createUrlTree(['/', lang, 'd3', 'login'], {
      queryParams: { ...(returnUrl ? { returnUrl } : {}), ...(reason ? { reason } : {}) },
    });

  if (loginService.isAuthenticated()) {
    return true;
  }

  if (loginService.hasValidRefreshToken()) {
    return loginService.refreshToken().pipe(
      map(() => true),
      catchError((error) => {
        // Only reached with an expired access token and a refused refresh: the
        // server has no live token of ours to revoke.
        loginService.logout({ revokeOnServer: false });
        return of(loginUrl(sessionEndReason(error)));
      })
    );
  }

  // Tokens still stored but the refresh token ran out: the session expired.
  if (loginService.getRefreshToken()) {
    loginService.logout({ revokeOnServer: false });
    return loginUrl('expired');
  }

  return loginUrl();
};

// For signed-out pages (login, forgot/reset password): a signed-in admin is sent
// to the dashboard instead of seeing a login form that would replace their session.
export const guestGuard: CanActivateFn = (
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot
) => {
  const loginService = inject(LoginService);
  const router = inject(Router);

  if (loginService.isAuthenticated() || loginService.hasValidRefreshToken()) {
    const lang = state.url.split('/')[1] || 'ar';
    const returnUrl = safeReturnUrl(route.queryParamMap.get('returnUrl'));
    // No return address: the first page they may open (BUG-2496 — not always the dashboard).
    return router.parseUrl(returnUrl ? withLang(returnUrl, lang) : inject(SidebarService).landingUrl(lang));
  }

  return true;
};
