import { Injectable } from '@angular/core';

/**
 * How long after the session ends error toasts stay quiet. The requests that fail with it
 * (the one that hit the 401 and any running alongside it) all fail within this time; the
 * login page's own errors are shown inline, not as toasts.
 */
export const SESSION_ENDING_QUIET_MS = 5000;

/**
 * BUG-4325 — set by AuthInterceptor when it signs the admin out and sends them to the login
 * page. The error still reaches the page that made the request (so it can reset its state),
 * but the "session ended" banner on the login page is the only message the admin should see:
 * SessionAwareToastrService drops error toasts while this is active.
 */
@Injectable({ providedIn: 'root' })
export class SessionEndingState {
  private endedAt: number | null = null;

  /** The interceptor is ending the session now. */
  begin(): void {
    this.endedAt = Date.now();
  }

  get isActive(): boolean {
    return this.endedAt !== null && Date.now() - this.endedAt < SESSION_ENDING_QUIET_MS;
  }
}
