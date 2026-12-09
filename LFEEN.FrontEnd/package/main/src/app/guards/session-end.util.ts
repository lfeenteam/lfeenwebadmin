import { HttpErrorResponse } from '@angular/common/http';

/**
 * Fixed codes the server puts in the body of every session 401 (TAS-2657):
 * `{ success: false, message, errorCode }`. Decisions use the code only — the
 * message is localized text and may change.
 * - On POST api/auth/refresh-token: every code except UNAUTHORIZED.
 * - On any other request: SESSION_ENDED_NEW_LOGIN / SESSION_REVOKED_PASSWORD_CHANGED /
 *   SESSION_REVOKED when the session was closed, UNAUTHORIZED otherwise.
 */
export type AuthErrorCode =
  | 'SESSION_ENDED_NEW_LOGIN'
  | 'SESSION_REVOKED_PASSWORD_CHANGED'
  | 'SESSION_REVOKED'
  | 'REFRESH_TOKEN_INVALID'
  | 'USER_INACTIVE'
  | 'UNAUTHORIZED';

/** Codes meaning the server closed this session: a refresh can't bring it back. */
const SESSION_CLOSED_CODES: readonly AuthErrorCode[] = [
  'SESSION_ENDED_NEW_LOGIN',
  'SESSION_REVOKED_PASSWORD_CHANGED',
  'SESSION_REVOKED',
];

/**
 * Why the admin was sent back to the login page (BUG-3003, TAS-2657). Passed as the
 * `reason` query param so the login page can say it instead of just showing an empty form.
 * - expired: the session ran out (token expired or invalid).
 * - elsewhere: the account signed in again on another device or browser.
 * - passwordChanged: the account's password was changed.
 * - revoked: the session was signed out or closed from the sessions screen.
 * - inactive: the account was deactivated.
 * - signedOut: the admin signed out in another tab of this browser (BUG-3173).
 */
export type SessionEndReason = 'expired' | 'elsewhere' | 'passwordChanged' | 'revoked' | 'inactive' | 'signedOut';

export const SESSION_END_REASONS: readonly SessionEndReason[] = [
  'expired',
  'elsewhere',
  'passwordChanged',
  'revoked',
  'inactive',
  'signedOut',
];

const REASON_BY_CODE: Partial<Record<AuthErrorCode, SessionEndReason>> = {
  SESSION_ENDED_NEW_LOGIN: 'elsewhere',
  SESSION_REVOKED_PASSWORD_CHANGED: 'passwordChanged',
  SESSION_REVOKED: 'revoked',
  USER_INACTIVE: 'inactive',
};

/** The server's fixed `errorCode` on an auth error, or null when there's none. */
export function authErrorCode(error: unknown): AuthErrorCode | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const code = error.error?.errorCode;
  return typeof code === 'string' && code ? (code as AuthErrorCode) : null;
}

/** True when the 401 says the server closed this session (no point refreshing). */
export function isSessionClosedError(error: unknown): boolean {
  const code = authErrorCode(error);
  return !!code && SESSION_CLOSED_CODES.includes(code);
}

/** Sorts the error that ended the session into a reason to show on the login page. */
export function sessionEndReason(error: unknown): SessionEndReason {
  const code = authErrorCode(error);
  return (code && REASON_BY_CODE[code]) || 'expired';
}

/** Reads the `reason` query param back, ignoring anything that isn't a known reason. */
export function parseSessionEndReason(value: string | null | undefined): SessionEndReason | null {
  return SESSION_END_REASONS.includes(value as SessionEndReason) ? (value as SessionEndReason) : null;
}
