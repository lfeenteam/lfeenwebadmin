import { HttpErrorResponse } from '@angular/common/http';
import { HOST_FAQ_BULK_MAX_ITEMS, HOST_FAQ_ERROR_CODES, HostFaqBulkItem } from './host-faq.model';

// Pure helpers for the export / bulk upload flow (TAS-4096). No Angular services here,
// so every rule below is covered by host-faq-bulk.util.spec.ts.

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ── The chosen file ──────────────────────────────────────────────────────────

export type BulkFileProblem = 'notJson' | 'noItems' | 'empty' | 'tooMany' | 'itemNotObject';

export type BulkFileResult =
  | { ok: true; items: HostFaqBulkItem[]; version: string | null; deleteIds: string[] }
  | { ok: false; problem: BulkFileProblem };

/**
 * Reads the JSON the admin picked. Accepted shapes:
 * - the export itself `{ version, items: [...] }` (its version is the state it was taken from);
 * - a bare array of questions (no version → the caller uses the last export's).
 * `deleteIds` (merge only) is read when the file carries it. Field values are left for the
 * server to validate — it lists every problem at once (400 BULK_FAQ_INVALID).
 */
export function parseBulkFile(text: string): BulkFileResult {
  let data: unknown;
  try {
    // A BOM from Windows editors would make JSON.parse fail.
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, problem: 'notJson' };
  }
  const items = Array.isArray(data) ? data : isObject(data) && Array.isArray(data['items']) ? data['items'] : null;
  if (!items) return { ok: false, problem: 'noItems' };
  if (!items.length) return { ok: false, problem: 'empty' };
  if (items.length > HOST_FAQ_BULK_MAX_ITEMS) return { ok: false, problem: 'tooMany' };
  if (!items.every(isObject)) return { ok: false, problem: 'itemNotObject' };

  const version = isObject(data) ? str(data['version']) : null;
  const rawDeleteIds = isObject(data) && Array.isArray(data['deleteIds']) ? data['deleteIds'] : [];
  const deleteIds = rawDeleteIds.map(str).filter((id): id is string => !!id);
  return { ok: true, items: items as HostFaqBulkItem[], version, deleteIds };
}

/** Reads `version` from the export's text; null when the body isn't the expected JSON. */
export function exportVersion(text: string): string | null {
  try {
    const data = JSON.parse(text.replace(/^﻿/, ''));
    return isObject(data) ? str(data['version']) : null;
  } catch {
    return null;
  }
}

/** host-faqs-2026-12-30.json — the date the admin took the backup. */
export function exportFileName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `host-faqs-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

// ── The preview / result ─────────────────────────────────────────────────────

export interface BulkPreviewEntry {
  id: string | null;
  questionAr: string;
  questionEn: string;
  /** Updated rows only: the fields that change. */
  fields: string[];
}

export interface BulkPreview {
  created: BulkPreviewEntry[];
  createdCount: number;
  updated: BulkPreviewEntry[];
  updatedCount: number;
  deleted: BulkPreviewEntry[];
  deletedCount: number;
  unchangedCount: number | null;
  totalAfter: number | null;
  activeAfter: number | null;
  versionAfter: string | null;
}

/** Success bodies are bare today; `{ success, data }` is unwrapped in case the relay adds it. */
export function unwrapEnvelope(res: unknown): unknown {
  if (isObject(res) && 'data' in res && 'success' in res) return res['data'];
  return res;
}

/** The changed fields of an updated row: a list of names, `[{ field }]`, or an object keyed by field. */
function changedFields(item: Json): string[] {
  const raw = item['changedFields'] ?? item['changes'] ?? item['fields'] ?? item['changed'];
  if (Array.isArray(raw)) {
    return raw
      .map(f => (typeof f === 'string' ? f : isObject(f) ? str(f['field']) ?? str(f['name']) : null))
      .filter((f): f is string => !!f);
  }
  if (isObject(raw)) return Object.keys(raw);
  return [];
}

function toEntry(raw: unknown, withFields: boolean): BulkPreviewEntry {
  if (typeof raw === 'string') return { id: raw, questionAr: '', questionEn: '', fields: [] };
  const item = isObject(raw) ? raw : {};
  // The question may sit on the row itself or under after / item / before.
  const source = [item, item['after'], item['item'], item['before']].filter(isObject);
  const pick = (key: string) => source.map(s => str(s[key])).find(Boolean) ?? '';
  return {
    id: pick('id') || null,
    questionAr: pick('questionAr'),
    questionEn: pick('questionEn'),
    fields: withFields ? changedFields(item) : [],
  };
}

function section(body: Json, key: 'created' | 'updated' | 'deleted'): { list: BulkPreviewEntry[]; count: number } {
  const raw = body[key];
  const list = Array.isArray(raw) ? raw.map(r => toEntry(r, key === 'updated')) : [];
  const count = num(body[`${key}Count`]) ?? num(raw) ?? list.length;
  return { list, count };
}

/**
 * The bulk response (preview or applied): created (list), updated (list with the changed
 * fields), deleted, unchangedCount, totalAfter, activeAfter, versionBefore, versionAfter.
 * A section sent as a bare number (or with a `<name>Count`) is read as its count.
 */
export function parseBulkPreview(res: unknown): BulkPreview {
  const body = unwrapEnvelope(res);
  const b = isObject(body) ? body : {};
  const created = section(b, 'created');
  const updated = section(b, 'updated');
  const deleted = section(b, 'deleted');
  return {
    created: created.list,
    createdCount: created.count,
    updated: updated.list,
    updatedCount: updated.count,
    deleted: deleted.list,
    deletedCount: deleted.count,
    unchangedCount: num(b['unchangedCount']),
    totalAfter: num(b['totalAfter']),
    activeAfter: num(b['activeAfter']),
    versionAfter: str(b['versionAfter']),
  };
}

/** Nothing would change: no row added, updated or deleted. */
export function isEmptyPreview(p: BulkPreview): boolean {
  return !p.createdCount && !p.updatedCount && !p.deletedCount;
}

// ── Errors ───────────────────────────────────────────────────────────────────

export type BulkErrorKind = 'invalid' | 'stale' | 'other';

export interface BulkError {
  kind: BulkErrorKind;
  status: number;
  errorCode: string | null;
  /** The server's message (already in the UI language), if any. */
  message: string | null;
  /** 400 BULK_FAQ_INVALID: every problem, as the server wrote it (e.g. "items[3].answerEn: REQUIRED"). */
  errors: string[];
}

/** The error body as an object — with responseType 'text' it arrives as a JSON string. */
export function errorBody(err: unknown): Json {
  const raw = (err as HttpErrorResponse)?.error;
  if (isObject(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return isObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/** `errors` as one line per problem: strings, `[{ field, message }]`, or `{ field: [messages] }`. */
function errorLines(raw: unknown): string[] {
  const join = (field: string | null, message: string | null) =>
    field && message ? `${field}: ${message}` : field ?? message;
  if (Array.isArray(raw)) {
    return raw
      .map(e => (typeof e === 'string' ? str(e) : isObject(e) ? join(str(e['field']), str(e['message']) ?? str(e['code'])) : null))
      .filter((l): l is string => !!l);
  }
  if (isObject(raw)) {
    return Object.entries(raw).flatMap(([field, value]) => {
      const messages = Array.isArray(value) ? value.map(str) : [str(value)];
      const kept = messages.filter((m): m is string => !!m);
      return kept.length ? kept.map(m => `${field}: ${m}`) : [field];
    });
  }
  return [];
}

/** One BULK_FAQ_INVALID line, split so the screen can say it in the UI language. */
export interface BulkErrorLine {
  /** 1-based position of the question in the file (items[3] → 4), or null for a file-level problem. */
  item: number | null;
  /** The field the problem is on (questionAr, displayOrder…), or a top-level name (version, items). */
  field: string | null;
  /** The server's code (REQUIRED, OUT_OF_RANGE, TOO_LONG, SAME_QUESTION_AS, DUPLICATE_OF_EXISTING…). */
  code: string | null;
  /** What follows the code, parentheses dropped ("1-100000", "max 4000", "items[4]", an id). */
  detail: string | null;
  /** SAME_QUESTION_AS items[4] → 5: the other question in the file. */
  otherItem: number | null;
  /** The line exactly as the server wrote it. */
  raw: string;
}

/**
 * "items[1].questionAr: REQUIRED" · "items[3].displayOrder: OUT_OF_RANGE (1-100000)" ·
 * "items[2].answerEn: TOO_LONG (max 4000)" · "items[5].questionAr: SAME_QUESTION_AS items[4]" ·
 * "items[6].questionAr: DUPLICATE_OF_EXISTING (ce7b2413-…)" · "version: REQUIRED".
 * A line in another shape keeps only `raw` (the screen then shows it as is).
 */
export function describeBulkErrorLine(raw: string): BulkErrorLine {
  const empty: BulkErrorLine = { item: null, field: null, code: null, detail: null, otherItem: null, raw };
  const m = /^\s*(?:items\[(\d+)\](?:\.([\w$]+))?|([\w$.]+))\s*:\s*(.+?)\s*$/.exec(raw);
  if (!m) return empty;
  const item = m[1] !== undefined ? Number(m[1]) + 1 : null;
  const field = m[2] ?? m[3] ?? null;
  const c = /^([A-Z][A-Z0-9_]+)\b\s*(.*)$/.exec(m[4]);
  if (!c) return { ...empty, item, field };
  const detail = c[2].replace(/^\((.*)\)$/, '$1').trim() || null;
  const other = detail ? /items\[(\d+)\]/.exec(detail) : null;
  return { item, field, code: c[1], detail, otherItem: other ? Number(other[1]) + 1 : null, raw };
}

export function parseBulkError(err: unknown): BulkError {
  const status = (err as HttpErrorResponse)?.status ?? 0;
  const body = errorBody(err);
  const errorCode = str(body['errorCode']) ?? str(body['code']);
  const message = str(body['message']);
  const errors = errorLines(body['errors']);

  if (status === 409 || errorCode === HOST_FAQ_ERROR_CODES.stale) {
    return { kind: 'stale', status, errorCode, message, errors: [] };
  }
  if (status === 400 && (errorCode === HOST_FAQ_ERROR_CODES.bulkInvalid || errors.length)) {
    return { kind: 'invalid', status, errorCode, message, errors };
  }
  return { kind: 'other', status, errorCode, message, errors };
}
