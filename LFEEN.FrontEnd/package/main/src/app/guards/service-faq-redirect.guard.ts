import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivateFn, Router } from '@angular/router';

/**
 * The service (worker) app FAQ is a tab of the FAQ page (TAS-2317). The old address
 * (/:lang/d3/service-faq) must still open that tab (BUG-3008).
 *
 * A string `redirectTo` with its own query (`client-faq?tab=service`) loses it, so the redirect
 * is a UrlTree built from the guard instead.
 */
export const serviceFaqRedirectGuard: CanActivateFn = (route: ActivatedRouteSnapshot) => {
  const lang = route.pathFromRoot.map(r => r.params['lang']).find(Boolean) || 'ar';
  return inject(Router).createUrlTree(['/', lang, 'd3', 'client-faq'], {
    queryParams: { tab: 'service' },
  });
};
