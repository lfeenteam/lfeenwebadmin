import { HttpErrorResponse } from '@angular/common/http';
import { isSessionClosedError, parseSessionEndReason, sessionEndReason } from './session-end.util';

const error401 = (body: unknown) => new HttpErrorResponse({ status: 401, error: body });

describe('session-end.util', () => {
  it('maps each server errorCode to its reason', () => {
    expect(sessionEndReason(error401({ errorCode: 'SESSION_ENDED_NEW_LOGIN' }))).toBe('elsewhere');
    expect(sessionEndReason(error401({ errorCode: 'SESSION_REVOKED_PASSWORD_CHANGED' }))).toBe('passwordChanged');
    expect(sessionEndReason(error401({ errorCode: 'SESSION_REVOKED' }))).toBe('revoked');
    expect(sessionEndReason(error401({ errorCode: 'USER_INACTIVE' }))).toBe('inactive');
    expect(sessionEndReason(error401({ errorCode: 'REFRESH_TOKEN_INVALID' }))).toBe('expired');
    expect(sessionEndReason(error401({ errorCode: 'UNAUTHORIZED' }))).toBe('expired');
  });

  it('never decides on the message text', () => {
    expect(sessionEndReason(error401({ message: 'تم تسجيل الدخول من جهاز آخر' }))).toBe('expired');
    expect(sessionEndReason(error401(null))).toBe('expired');
    expect(sessionEndReason(new Error('No refresh token available'))).toBe('expired');
  });

  it('flags only closed-session codes as not worth refreshing', () => {
    expect(isSessionClosedError(error401({ errorCode: 'SESSION_ENDED_NEW_LOGIN' }))).toBeTrue();
    expect(isSessionClosedError(error401({ errorCode: 'SESSION_REVOKED_PASSWORD_CHANGED' }))).toBeTrue();
    expect(isSessionClosedError(error401({ errorCode: 'SESSION_REVOKED' }))).toBeTrue();
    expect(isSessionClosedError(error401({ errorCode: 'UNAUTHORIZED' }))).toBeFalse();
    expect(isSessionClosedError(error401(null))).toBeFalse();
  });

  it('accepts only known reasons from the query param', () => {
    expect(parseSessionEndReason('passwordChanged')).toBe('passwordChanged');
    expect(parseSessionEndReason('signedOut')).toBe('signedOut');
    expect(parseSessionEndReason('bogus')).toBeNull();
    expect(parseSessionEndReason(null)).toBeNull();
  });
});
