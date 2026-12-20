import { HttpErrorResponse } from '@angular/common/http';
import { isRecordGoneError } from './api-error.util';

const httpError = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

describe('isRecordGoneError (BUG-4375)', () => {
  it('detects the 404 the API sends for a deleted offer / article / role', () => {
    expect(isRecordGoneError(httpError(404, { success: false, errorCode: 'OFFER_NOT_FOUND', message: 'العرض غير موجود.' }))).toBeTrue();
    expect(isRecordGoneError(httpError(404, { code: 'ROLE_NOT_FOUND' }))).toBeTrue();
  });

  it('detects a 404 with an API body even without a code (e.g. ProblemDetails)', () => {
    expect(isRecordGoneError(httpError(404, { title: 'Not Found', status: 404 }))).toBeTrue();
    expect(isRecordGoneError(httpError(404, { success: false, message: 'غير موجود' }))).toBeTrue();
  });

  it('detects a *_NOT_FOUND code that arrives with another status', () => {
    expect(isRecordGoneError(httpError(400, { success: false, errorCode: 'FAQ_ARTICLE_NOT_FOUND' }))).toBeTrue();
  });

  it('does not treat a missing route or a proxy page as a deleted record', () => {
    expect(isRecordGoneError(httpError(404, null))).toBeFalse();
    expect(isRecordGoneError(httpError(404, '<html>Not Found</html>'))).toBeFalse();
  });

  it('leaves every other error as it is (no reload for them)', () => {
    expect(isRecordGoneError(httpError(400, { errorCode: 'OFFER_ACTIVE_DELETE_NOT_ALLOWED', message: 'x' }))).toBeFalse();
    expect(isRecordGoneError(httpError(400, { message: 'invalid id' }))).toBeFalse();
    expect(isRecordGoneError(httpError(409, { errorCode: 'RoleHasAssignedEmployees' }))).toBeFalse();
    expect(isRecordGoneError(httpError(403, null))).toBeFalse();
    expect(isRecordGoneError(httpError(500, { message: 'boom' }))).toBeFalse();
    expect(isRecordGoneError(httpError(0, new ProgressEvent('error')))).toBeFalse();
  });

  it('is safe with no error at all', () => {
    expect(isRecordGoneError(undefined)).toBeFalse();
    expect(isRecordGoneError(null)).toBeFalse();
    expect(isRecordGoneError({})).toBeFalse();
  });
});
