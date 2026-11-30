import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  AuthenticatorSetup,
  TwoFactorCodesResponse,
  TwoFactorMessageResponse,
  TwoFactorStatus,
} from '../interfaces/two-factor.model';

/**
 * The signed-in admin's own 2FA settings (TAS-2362). The sign-in step itself
 * (send-code / verify) lives in LoginService since it runs before there is a session.
 */
@Injectable({ providedIn: 'root' })
export class TwoFactorService {
  private http = inject(HttpClient);
  private baseUrl = `${environment.apiBaseUrl}/api/auth/2fa`;

  getStatus(): Observable<TwoFactorStatus> {
    return this.http.get<TwoFactorStatus>(`${this.baseUrl}/status`);
  }

  /** Safe to call again: returns the same key until the authenticator is enabled. */
  setupAuthenticator(): Observable<AuthenticatorSetup> {
    return this.http.post<AuthenticatorSetup>(`${this.baseUrl}/authenticator/setup`, {});
  }

  enableAuthenticator(code: string): Observable<TwoFactorCodesResponse> {
    return this.http.post<TwoFactorCodesResponse>(`${this.baseUrl}/authenticator/enable`, { code });
  }

  /** Emails a 6-digit code to the admin's own address. */
  sendEmailSetupCode(): Observable<TwoFactorMessageResponse> {
    return this.http.post<TwoFactorMessageResponse>(`${this.baseUrl}/email/send-setup-code`, {});
  }

  enableEmail(code: string): Observable<TwoFactorCodesResponse> {
    return this.http.post<TwoFactorCodesResponse>(`${this.baseUrl}/email/enable`, { code });
  }

  /** Turns off every method and deletes the authenticator key and the recovery codes. */
  disable(password: string): Observable<TwoFactorMessageResponse> {
    return this.http.post<TwoFactorMessageResponse>(`${this.baseUrl}/disable`, { password });
  }

  /** Replaces all recovery codes; the old ones stop working at once. */
  regenerateRecoveryCodes(password: string): Observable<TwoFactorCodesResponse> {
    return this.http.post<TwoFactorCodesResponse>(`${this.baseUrl}/recovery-codes/regenerate`, { password });
  }
}

/** Seconds to wait after a 429 (Retry-After, or a minute when the header isn't exposed). */
export function retryAfterSeconds(err: unknown): number | null {
  if (!(err instanceof HttpErrorResponse) || err.status !== 429) return null;
  const header = Number(err.headers?.get('Retry-After'));
  return Number.isFinite(header) && header > 0 ? Math.ceil(header) : 60;
}
