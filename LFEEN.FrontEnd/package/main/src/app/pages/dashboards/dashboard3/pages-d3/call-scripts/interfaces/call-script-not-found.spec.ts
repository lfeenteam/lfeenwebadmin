import { HttpErrorResponse } from '@angular/common/http';
import { isCallScriptNotFound } from './call-script-error.util';

const httpError = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

describe('isCallScriptNotFound (BUG-4359)', () => {
  it('detects the real 404 the API sends for a deleted version', () => {
    expect(isCallScriptNotFound(httpError(404, { success: false, errorCode: 'IVR_SCRIPT_NOT_FOUND', message: 'التسجيل غير موجود.' }))).toBeTrue();
  });

  it('detects the code inside a 200 { success: false } the service turns into a 400', () => {
    expect(isCallScriptNotFound(httpError(400, { success: false, errorCode: 'IVR_SCRIPT_NOT_FOUND' }))).toBeTrue();
  });

  it('detects the code when it arrives in `code` instead of `errorCode`', () => {
    expect(isCallScriptNotFound(httpError(404, { code: 'IVR_SCRIPT_NOT_FOUND' }))).toBeTrue();
  });

  it('leaves the other errors as they are (no reload for them)', () => {
    expect(isCallScriptNotFound(httpError(409, { errorCode: 'IVR_SCRIPT_SCENARIO_CONFLICT' }))).toBeFalse();
    expect(isCallScriptNotFound(httpError(400, { errorCode: 'IVR_SCRIPT_DELETE_ACTIVE_NOT_ALLOWED' }))).toBeFalse();
    expect(isCallScriptNotFound(httpError(400, { errorCode: 'IVR_SCRIPT_LAST_ACTIVE_CONFIRM_REQUIRED' }))).toBeFalse();
    expect(isCallScriptNotFound(httpError(500, null))).toBeFalse();
    expect(isCallScriptNotFound(httpError(0, new ProgressEvent('error')))).toBeFalse();
  });

  it('does not treat a bare 404 without the code as a deleted version', () => {
    expect(isCallScriptNotFound(httpError(404, '<html>Not Found</html>'))).toBeFalse();
  });

  it('is safe with no error at all', () => {
    expect(isCallScriptNotFound(undefined)).toBeFalse();
    expect(isCallScriptNotFound(null)).toBeFalse();
  });
});
