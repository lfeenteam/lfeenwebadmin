import { BidiIsolatePipe, FSI, PDI, bidiIsolate, bidiIsolateParams } from './bidi-isolate.pipe';

describe('bidiIsolate (BUG-4208)', () => {
  it('wraps a Latin name that ends with ")" in FSI…PDI', () => {
    expect(bidiIsolate('Lfeen QA (internal tests)')).toBe(`${FSI}Lfeen QA (internal tests)${PDI}`);
  });

  it('wraps an Arabic name too (FSI picks its direction from the first letter)', () => {
    expect(bidiIsolate('نظام الكاشير - سبيل (test)')).toBe(`${FSI}نظام الكاشير - سبيل (test)${PDI}`);
  });

  it('does not wrap twice', () => {
    const once = bidiIsolate('abc') as string;
    expect(bidiIsolate(once)).toBe(once);
  });

  it('leaves empty, null, undefined and non-strings as they are', () => {
    expect(bidiIsolate('')).toBe('');
    expect(bidiIsolate(null)).toBeNull();
    expect(bidiIsolate(undefined)).toBeUndefined();
    expect(bidiIsolate(5)).toBe(5);
  });

  it('isolates every string param and keeps the rest', () => {
    expect(bidiIsolateParams({ name: 'A (b)', count: 3, none: null })).toEqual({
      name: `${FSI}A (b)${PDI}`, count: 3, none: null,
    });
    expect(bidiIsolateParams(null)).toBeNull();
    expect(bidiIsolateParams(undefined)).toBeUndefined();
  });

  it('does not change the object it was given', () => {
    const params = { name: 'x' };
    bidiIsolateParams(params);
    expect(params.name).toBe('x');
  });

  it('pipe gives the same result as bidiIsolateParams', () => {
    expect(new BidiIsolatePipe().transform({ name: 'Lfeen QA (internal tests)' }))
      .toEqual({ name: `${FSI}Lfeen QA (internal tests)${PDI}` });
  });

  it('keeps the visible text unchanged once the marks are stripped', () => {
    const shown = `إيقاف «${bidiIsolate('Lfeen QA (internal tests)')}»؟`;
    expect(shown.replace(/[\u2068\u2069]/g, '')).toBe('إيقاف «Lfeen QA (internal tests)»؟');
  });
});
