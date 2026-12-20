import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { employeeActionErrorMessage, isEmployeeGoneError } from './employee-action-error.util';

describe('employee action errors (BUG-3908)', () => {
  const translate = { instant: (key: string) => `t:${key}` } as unknown as TranslateService;
  const FALLBACK = 'd3.toast.deactivateEmployeeError';
  const res = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

  it('400 own account: shows errors[].message', () => {
    const err = res(400, { errorCode: 'VALIDATION_ERROR', errors: [{ field: 'UserId', message: 'لا يمكنك تعطيل حسابك الخاص.' }] });
    expect(employeeActionErrorMessage(err, translate, FALLBACK)).toBe('لا يمكنك تعطيل حسابك الخاص.');
    expect(isEmployeeGoneError(err)).toBeFalse();
  });

  it('404 deleted elsewhere: shows message and is "gone"', () => {
    const err = res(404, { message: 'لم يتم العثور على الموظف.' });
    expect(employeeActionErrorMessage(err, translate, FALLBACK)).toBe('لم يتم العثور على الموظف.');
    expect(isEmployeeGoneError(err)).toBeTrue();
  });

  it('*_NOT_FOUND code counts as gone even with another status', () => {
    expect(isEmployeeGoneError(res(400, { errorCode: 'EMPLOYEE_NOT_FOUND' }))).toBeTrue();
  });

  it('403 with empty body: falls back to the generic text', () => {
    expect(employeeActionErrorMessage(res(403, null), translate, FALLBACK)).toBe(`t:${FALLBACK}`);
  });

  it('500 / network: keeps the generic text even if the server sent a message', () => {
    expect(employeeActionErrorMessage(res(500, { message: 'Internal' }), translate, FALLBACK)).toBe(`t:${FALLBACK}`);
    expect(employeeActionErrorMessage(res(0, null), translate, FALLBACK)).toBe(`t:${FALLBACK}`);
  });

  it('429: shared transport message', () => {
    expect(employeeActionErrorMessage(res(429, null), translate, FALLBACK)).toBe('t:common.httpErrors.tooManyRequests');
  });
});
