import { Injectable, Injector } from '@angular/core';
import { HttpErrorResponse, HttpEvent, HttpHandler, HttpInterceptor, HttpRequest } from '@angular/common/http';
import { Observable, catchError, throwError } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { StaleStateNotice, isStaleError } from './stale-state.util';

export const STALE_STATE_MESSAGE_KEY = 'common.staleState.message';

/**
 * TAS-3308 — one message for "this record changed in another session" (409 STALE_STATE).
 * Every other error, other 409s included, passes through untouched. The error still reaches
 * the page, which reloads its data with isStaleError(err).
 */
@Injectable()
export class StaleStateInterceptor implements HttpInterceptor {
  // Resolved lazily: TranslateService loads its files through HttpClient, which needs the interceptors.
  constructor(private injector: Injector) {}

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    return next.handle(req).pipe(
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && isStaleError(err)) {
          const text = this.injector.get(TranslateService).instant(STALE_STATE_MESSAGE_KEY);
          this.injector.get(ToastrService).warning(text);
          // After our toast: the page's own toast for this same error is dropped.
          this.injector.get(StaleStateNotice).begin();
        }
        return throwError(() => err);
      })
    );
  }
}
