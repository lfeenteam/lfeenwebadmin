import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { actionErrorMessage, classifyLoadError, FORBIDDEN_ACTION_KEY } from './api-error.util';

// BUG-3836: a 403 (the real [HasPermission] refusal has an empty body) must read "no permission",
// never "check your connection" / a generic failure — while every other status keeps its old text.
describe('api-error.util 403 handling (BUG-3836)', () => {
  const translate = { instant: (key: string) => `t:${key}` } as unknown as TranslateService;
  const http = (status: number, error: unknown = null) => new HttpErrorResponse({ status, error });

  describe('classifyLoadError', () => {
    it('a 403 with an empty body is "forbidden"', () => {
      expect(classifyLoadError(http(403))).toBe('forbidden');
    });

    it('a 403 with a FORBIDDEN body is "forbidden"', () => {
      expect(classifyLoadError(http(403, { success: false, errorCode: 'FORBIDDEN' }))).toBe('forbidden');
    });

    it('keeps 404 / 400 / *_NOT_FOUND as "notFound"', () => {
      expect(classifyLoadError(http(404))).toBe('notFound');
      expect(classifyLoadError(http(400))).toBe('notFound');
      expect(classifyLoadError(http(500, { errorCode: 'UNIT_NOT_FOUND' }))).toBe('notFound');
    });

    it('keeps a dropped connection, 500, 503 and 401 as "error" (retry stays)', () => {
      expect(classifyLoadError(http(0))).toBe('error');
      expect(classifyLoadError(http(500))).toBe('error');
      expect(classifyLoadError(http(503))).toBe('error');
      expect(classifyLoadError(http(401))).toBe('error');
    });
  });

  describe('actionErrorMessage', () => {
    it('a 403 with an empty body shows the no-permission text', () => {
      expect(actionErrorMessage(http(403), translate, 'd3.toast.saveError')).toBe(`t:${FORBIDDEN_ACTION_KEY}`);
    });

    it('a 403 that carries its own message (a business rule) keeps that message', () => {
      expect(actionErrorMessage(http(403, { message: 'الوحدة تابعة لمضيف آخر' }), translate, 'd3.toast.saveError'))
        .toBe('الوحدة تابعة لمضيف آخر');
    });

    it('any other failure keeps the old behaviour: server text, else the given fallback', () => {
      expect(actionErrorMessage(http(500), translate, 'd3.toast.saveError')).toBe('t:d3.toast.saveError');
      expect(actionErrorMessage(http(0), translate, 'd3.toast.errorOp')).toBe('t:d3.toast.errorOp');
      expect(actionErrorMessage(http(400, { errors: [{ field: 'name', message: 'الاسم مطلوب' }] }), translate, 'd3.toast.saveError'))
        .toBe('الاسم مطلوب');
    });
  });
});
