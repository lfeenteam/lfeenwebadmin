import { TwoFactorMethod } from './login.model';

/** GET auth/2fa/status — the signed-in admin's own 2FA settings (TAS-2362). */
export interface TwoFactorStatus {
  /** A code is asked for at sign-in (any method is on). */
  enabled: boolean;
  authenticatorEnabled: boolean;
  /** Despite the name, true means the email method is turned on. */
  emailAvailable: boolean;
  recoveryCodesRemaining: number;
}

export interface AuthenticatorSetup {
  sharedKey: string;
  authenticatorUri: string;
}

/**
 * Returned by authenticator/enable, email/enable and recovery-codes/regenerate.
 * `recoveryCodes` comes only the first time 2FA is turned on (and on every regenerate);
 * it is null when the admin already had codes — they are never shown again.
 */
export interface TwoFactorCodesResponse {
  success: boolean;
  message?: string;
  recoveryCodes?: string[] | null;
}

export interface TwoFactorMessageResponse {
  success: boolean;
  message?: string;
}

/** Shown below this many remaining codes as a nudge to regenerate. */
export const LOW_RECOVERY_CODES = 2;

const CANONICAL_METHODS: TwoFactorMethod[] = ['Authenticator', 'Email', 'RecoveryCode'];

/** Server values in our casing; unknown values dropped, order and duplicates normalized. */
export function normalizeTwoFactorMethods(methods: readonly string[] | null | undefined): TwoFactorMethod[] {
  const wanted = new Set((methods ?? []).map(m => String(m).trim().toLowerCase()));
  return CANONICAL_METHODS.filter(m => wanted.has(m.toLowerCase()));
}

function readJwtClaims(token: string | null | undefined): Record<string, unknown> | null {
  try {
    const payload = token?.split('.')[1];
    if (!payload) return null;
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const claims = JSON.parse(json);
    return claims && typeof claims === 'object' ? claims : null;
  } catch {
    return null;
  }
}

/** Expiry of the 2FA challenge token (a JWT), or null when it can't be read. */
export function twoFactorTokenExpiry(token: string | null | undefined): Date | null {
  const exp = readJwtClaims(token)?.['exp'];
  return typeof exp === 'number' ? new Date(exp * 1000) : null;
}

/**
 * When the challenge token stops working, in this browser's clock: its lifetime
 * (exp − iat, server time) counted from `receivedAt`, so a wrong local clock can't
 * end the step early. Falls back to `exp` when the token has no `iat`; null when unreadable.
 */
export function twoFactorDeadline(token: string | null | undefined, receivedAt = Date.now()): number | null {
  const claims = readJwtClaims(token);
  const exp = claims?.['exp'];
  const iat = claims?.['iat'] ?? claims?.['nbf'];
  if (typeof exp !== 'number') return null;
  return typeof iat === 'number' && exp > iat ? receivedAt + (exp - iat) * 1000 : exp * 1000;
}
