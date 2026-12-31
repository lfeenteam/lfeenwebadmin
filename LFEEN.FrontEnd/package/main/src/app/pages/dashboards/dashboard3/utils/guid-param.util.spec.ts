import { isGuid, readGuidParam } from './guid-param.util';

describe('guid-param.util (?accountId=, BUG-5315)', () => {
  const id = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

  it('accepts a GUID in any case', () => {
    expect(isGuid(id)).toBeTrue();
    expect(isGuid(id.toUpperCase())).toBeTrue();
  });

  it('rejects text, partial or braced GUIDs and empty values', () => {
    for (const v of ['abc', '123', `${id}x`, id.slice(1), `{${id}}`, id.replace(/-/g, ''), ` ${id}`, '', null, undefined]) {
      expect(isGuid(v)).withContext(String(v)).toBeFalse();
    }
  });

  it('keeps a valid GUID (trimmed)', () => {
    expect(readGuidParam(id)).toEqual({ id, invalid: false });
    expect(readGuidParam(`  ${id} `)).toEqual({ id, invalid: false });
  });

  it('marks a non-GUID as invalid and drops it', () => {
    expect(readGuidParam('abc')).toEqual({ id: null, invalid: true });
  });

  it('treats a missing or blank param as no filter, not invalid', () => {
    expect(readGuidParam(null)).toEqual({ id: null, invalid: false });
    expect(readGuidParam(undefined)).toEqual({ id: null, invalid: false });
    expect(readGuidParam('   ')).toEqual({ id: null, invalid: false });
  });
});
