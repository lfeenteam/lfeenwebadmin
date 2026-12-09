import { Injectable, Injector } from '@angular/core';
import { HttpEvent, HttpHandler, HttpInterceptor, HttpRequest, HttpResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { SIDEBAR_COUNTS_ENABLED, SidebarCountsService } from '../pages/dashboards/dashboard3/services/sidebar-counts.service';

/**
 * Requests that can change a sidebar count (TAS-2711): complaint tickets, the
 * additional-conditions review (per account / property / unit), and the reported-reviews queue.
 */
const COUNTED_URL = /\/api\/(complaints|tickets|client-tickets|bookings\/reviews)(\/|\?|$)|\/additional-conditions(\/|\?|$)/i;

/**
 * After a successful change on a counted page, re-reads the sidebar counts — so an action
 * taken anywhere (a list, a details page, a dialog) updates the badge without each page
 * having to remember to.
 */
@Injectable()
export class SidebarCountsInterceptor implements HttpInterceptor {
  // Resolved lazily: the counts service uses HttpClient, which needs the interceptors.
  constructor(private injector: Injector) {}

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (!SIDEBAR_COUNTS_ENABLED || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || !COUNTED_URL.test(req.url)) {
      return next.handle(req);
    }
    return next.handle(req).pipe(
      tap(event => {
        if (event instanceof HttpResponse && event.ok) {
          this.injector.get(SidebarCountsService).refresh(true);
        }
      })
    );
  }
}
