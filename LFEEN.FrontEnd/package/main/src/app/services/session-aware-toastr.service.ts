import { Injectable, inject } from '@angular/core';
import { ActiveToast, IndividualConfig, ToastrService } from 'ngx-toastr';
import { SessionEndingState } from '../guards/session-ending.state';
import { StaleStateNotice } from '../guards/stale-state.util';

/**
 * BUG-4325 — the app's ToastrService. When the session ends during a request (refresh token
 * refused, or the session closed by a sign-in elsewhere), AuthInterceptor redirects to the
 * login page and still passes the error on to the page, whose save handler would toast the
 * raw server text ("Invalid refresh token.") on top of the login page's banner. Error toasts
 * are dropped for that moment only; every other toast, and every other time, is unchanged.
 */
@Injectable()
export class SessionAwareToastrService extends ToastrService {
  private readonly sessionEnding = inject(SessionEndingState);
  private readonly staleNotice = inject(StaleStateNotice);

  override error<ConfigPayload = any>(
    message?: string,
    title?: string,
    override?: Partial<IndividualConfig<ConfigPayload>>
  ): ActiveToast<any> {
    // Like a prevented duplicate in ngx-toastr itself: no toast, no ActiveToast.
    if (this.sessionEnding.isActive || this.staleNotice.isActive) return null as unknown as ActiveToast<any>;
    return super.error(message, title, override);
  }

  /**
   * TAS-3308: the page's own warning for a STALE_STATE error the interceptor already
   * announced (same task only — see StaleStateNotice).
   */
  override warning<ConfigPayload = any>(
    message?: string,
    title?: string,
    override?: Partial<IndividualConfig<ConfigPayload>>
  ): ActiveToast<any> {
    if (this.staleNotice.isActive) return null as unknown as ActiveToast<any>;
    return super.warning(message, title, override);
  }
}
