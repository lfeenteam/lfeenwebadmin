import { Injectable, Injector } from '@angular/core';
import { HttpEvent, HttpHandler, HttpInterceptor, HttpRequest, HttpResponse } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { CrossTabSyncService } from '../services/cross-tab-sync.service';

/**
 * TAS-3308 — the data synced between tabs, by the API path of the requests that change it.
 * Approval pages first (complaints, wallet, activation requests, profile changes, roles).
 */
export const CROSS_TAB_ENTITIES: ReadonlyArray<{ entity: string; pattern: RegExp }> = [
  { entity: 'complaints', pattern: /\/api\/(complaints|tickets|client-tickets)(\/|\?|$)/i },
  { entity: 'wallet', pattern: /\/api\/wallet\//i },
  { entity: 'activation-requests', pattern: /\/api\/admin\/demo-accounts\/activation-requests(\/|\?|$)/i },
  { entity: 'profile-changes', pattern: /\/api\/accounts\/[^/?]+\/profile-changes(\/|\?|$)/i },
  { entity: 'roles', pattern: /\/api\/(roles|departments)(\/|\?|$)/i },
];

/** The synced entity a request changes, or null (reads never change anything). */
export function crossTabEntityFor(method: string, url: string): string | null {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  return CROSS_TAB_ENTITIES.find(e => e.pattern.test(url))?.entity ?? null;
}

/**
 * After a change succeeds, tells the other tabs — so an action taken anywhere (a list, a
 * details page, a dialog) refreshes the other tabs without each page having to remember to.
 */
@Injectable()
export class CrossTabPublishInterceptor implements HttpInterceptor {
  // Resolved lazily: the sync service uses TranslateService, which loads through HttpClient.
  constructor(private injector: Injector) {}

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    const entity = crossTabEntityFor(req.method, req.url);
    if (!entity) return next.handle(req);
    return next.handle(req).pipe(
      tap(event => {
        if (event instanceof HttpResponse && event.ok) {
          this.injector.get(CrossTabSyncService).publish({ entity, action: req.method });
        }
      })
    );
  }
}
