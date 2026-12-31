import { HttpErrorResponse } from '@angular/common/http';
import {
  describeBulkErrorLine,
  exportFileName,
  exportVersion,
  isEmptyPreview,
  parseBulkError,
  parseBulkFile,
  parseBulkPreview,
} from './host-faq-bulk.util';

const q = (n: number) => ({ questionAr: `سؤال ${n}`, questionEn: `Q ${n}`, answerAr: 'ج', answerEn: 'A', displayOrder: n, isActive: true });

describe('host FAQ bulk helpers (TAS-4096)', () => {
  describe('parseBulkFile', () => {
    it('reads the export itself: items, version and deleteIds', () => {
      const r = parseBulkFile(JSON.stringify({ version: 'v1', exportedAtUtc: 'x', count: 2, items: [q(1), q(2)], deleteIds: ['a', '', 7] }));
      expect(r).toEqual({ ok: true, items: [q(1), q(2)], version: 'v1', deleteIds: ['a'] });
    });

    it('accepts a bare array (no version → the caller uses the last export)', () => {
      const r = parseBulkFile(JSON.stringify([q(1)]));
      expect(r.ok && r.version).toBeNull();
      expect(r.ok && r.items.length).toBe(1);
    });

    it('ignores a UTF-8 BOM', () => {
      expect(parseBulkFile('﻿' + JSON.stringify({ version: 'v', items: [q(1)] })).ok).toBeTrue();
    });

    it('rejects broken files before any request', () => {
      expect(parseBulkFile('{oops')).toEqual({ ok: false, problem: 'notJson' });
      expect(parseBulkFile('{"version":"v"}')).toEqual({ ok: false, problem: 'noItems' });
      expect(parseBulkFile('{"version":"v","items":[]}')).toEqual({ ok: false, problem: 'empty' });
      expect(parseBulkFile('{"items":[1,2]}')).toEqual({ ok: false, problem: 'itemNotObject' });
      const tooMany = Array.from({ length: 201 }, (_, i) => q(i + 1));
      expect(parseBulkFile(JSON.stringify({ items: tooMany }))).toEqual({ ok: false, problem: 'tooMany' });
    });

    it('allows exactly 200 questions', () => {
      const max = Array.from({ length: 200 }, (_, i) => q(i + 1));
      expect(parseBulkFile(JSON.stringify({ version: 'v', items: max })).ok).toBeTrue();
    });
  });

  it('exportVersion reads the version from the export text', () => {
    expect(exportVersion('{"version":"3fa1","items":[]}')).toBe('3fa1');
    expect(exportVersion('not json')).toBeNull();
    expect(exportVersion('[]')).toBeNull();
  });

  it('exportFileName carries the local date', () => {
    expect(exportFileName(new Date(2026, 11, 30, 23, 5))).toBe('host-faqs-2026-12-30.json');
  });

  describe('parseBulkPreview', () => {
    it('reads lists, changed fields and the totals', () => {
      const p = parseBulkPreview({
        created: [q(61)],
        updated: [{ id: 'u1', questionAr: 'سؤال 12', changedFields: ['answerAr', 'DisplayOrder'] }],
        deleted: [{ id: 'd1', questionAr: 'سؤال 9' }],
        unchangedCount: 57,
        totalAfter: 60,
        activeAfter: 58,
        versionBefore: 'v1',
        versionAfter: 'v2',
      });
      expect(p.createdCount).toBe(1);
      expect(p.created[0].questionAr).toBe('سؤال 61');
      expect(p.updated[0]).toEqual({ id: 'u1', questionAr: 'سؤال 12', questionEn: '', fields: ['answerAr', 'DisplayOrder'] });
      expect(p.deletedCount).toBe(1);
      expect(p.unchangedCount).toBe(57);
      expect(p.totalAfter).toBe(60);
      expect(p.activeAfter).toBe(58);
      expect(p.versionAfter).toBe('v2');
      expect(isEmptyPreview(p)).toBeFalse();
    });

    it('reads the changed fields in the other shapes the server may use', () => {
      const p = parseBulkPreview({
        updated: [
          { id: 'a', changes: { answerEn: { before: 'x', after: 'y' } } },
          { id: 'b', fields: [{ field: 'isActive' }] },
          { after: { id: 'c', questionEn: 'Q c' }, changed: ['questionEn'] },
        ],
      });
      expect(p.updated.map(u => u.fields)).toEqual([['answerEn'], ['isActive'], ['questionEn']]);
      expect(p.updated[2].id).toBe('c');
      expect(p.updated[2].questionEn).toBe('Q c');
    });

    it('reads counts sent as numbers, and unwraps { success, data }', () => {
      const p = parseBulkPreview({ success: true, data: { created: 0, updated: 0, deleted: 3, deletedCount: 3 } });
      expect(p.deletedCount).toBe(3);
      expect(p.deleted).toEqual([]);
      expect(p.unchangedCount).toBeNull();
    });

    it('a preview with nothing to add, update or delete is empty', () => {
      expect(isEmptyPreview(parseBulkPreview({ created: [], updated: [], deleted: [], unchangedCount: 60 }))).toBeTrue();
    });

    it('a deleted id sent as a bare string keeps the id', () => {
      expect(parseBulkPreview({ deleted: ['id-9'] }).deleted[0].id).toBe('id-9');
    });
  });

  describe('describeBulkErrorLine (Noor AI note, 31/12)', () => {
    it('splits the lines the server sends', () => {
      expect(describeBulkErrorLine('items[1].questionAr: REQUIRED')).toEqual(jasmine.objectContaining(
        { item: 2, field: 'questionAr', code: 'REQUIRED', detail: null, otherItem: null }));
      expect(describeBulkErrorLine('items[3].displayOrder: OUT_OF_RANGE (1-100000)')).toEqual(jasmine.objectContaining(
        { item: 4, field: 'displayOrder', code: 'OUT_OF_RANGE', detail: '1-100000' }));
      expect(describeBulkErrorLine('items[2].answerEn: TOO_LONG (max 4000)')).toEqual(jasmine.objectContaining(
        { item: 3, code: 'TOO_LONG', detail: 'max 4000' }));
      expect(describeBulkErrorLine('items[5].questionAr: SAME_QUESTION_AS items[4]')).toEqual(jasmine.objectContaining(
        { item: 6, code: 'SAME_QUESTION_AS', otherItem: 5 }));
      expect(describeBulkErrorLine('items[6].questionAr: DUPLICATE_OF_EXISTING (ce7b2413-aa)')).toEqual(jasmine.objectContaining(
        { code: 'DUPLICATE_OF_EXISTING', detail: 'ce7b2413-aa' }));
      expect(describeBulkErrorLine('version: REQUIRED')).toEqual(jasmine.objectContaining(
        { item: null, field: 'version', code: 'REQUIRED' }));
    });

    it('keeps a line in another shape as raw only', () => {
      const line = describeBulkErrorLine('Something went wrong');
      expect(line).toEqual({ item: null, field: null, code: null, detail: null, otherItem: null, raw: 'Something went wrong' });
    });
  });

  describe('parseBulkError', () => {
    const http = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

    it('400 BULK_FAQ_INVALID lists every problem as the server wrote it', () => {
      const e = parseBulkError(http(400, {
        success: false, errorCode: 'BULK_FAQ_INVALID', message: 'الملف فيه أخطاء',
        errors: ['items[3].answerEn: REQUIRED', { field: 'items[5].displayOrder', message: 'OUT_OF_RANGE' }],
      }));
      expect(e.kind).toBe('invalid');
      expect(e.message).toBe('الملف فيه أخطاء');
      expect(e.errors).toEqual(['items[3].answerEn: REQUIRED', 'items[5].displayOrder: OUT_OF_RANGE']);
    });

    it('reads ValidationProblemDetails-style errors too', () => {
      const e = parseBulkError(http(400, { errorCode: 'BULK_FAQ_INVALID', errors: { 'items[0].questionAr': ['REQUIRED'] } }));
      expect(e.errors).toEqual(['items[0].questionAr: REQUIRED']);
    });

    it('409 STALE_STATE is "stale" (also when the body is a JSON string)', () => {
      expect(parseBulkError(http(409, { errorCode: 'STALE_STATE' })).kind).toBe('stale');
      expect(parseBulkError(http(409, '{"errorCode":"STALE_STATE"}')).kind).toBe('stale');
    });

    it('anything else is "other"', () => {
      expect(parseBulkError(http(403, { message: 'x' })).kind).toBe('other');
      expect(parseBulkError(http(500, null)).kind).toBe('other');
    });
  });
});
