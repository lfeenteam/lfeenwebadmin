import { Pipe, PipeTransform } from '@angular/core';

/** U+2068 FIRST STRONG ISOLATE / U+2069 POP DIRECTIONAL ISOLATE (invisible). */
export const FSI = '\u2068';
export const PDI = '\u2069';

/**
 * Wraps a value put into a sentence (a system name, a file name…) in FSI…PDI, so its
 * direction comes from its own first letter and stays inside it (BUG-4208).
 * Without it, "إيقاف «Lfeen QA (internal tests)»؟" shows as "…(tests«»؟": the ")" at the
 * end of the Latin name and the "»؟" after it are neutral and take the Arabic direction.
 * Same as <bdi>, for text that is built by `translate` and can't hold markup.
 * Empty / non-string values and values already wrapped are returned as they are.
 */
export function bidiIsolate<T>(value: T): T | string {
  if (typeof value !== 'string' || !value) return value;
  if (value.startsWith(FSI) && value.endsWith(PDI)) return value;
  return FSI + value + PDI;
}

/** Same as `bidiIsolate` for every string value of a translate-params object. */
export function bidiIsolateParams<T extends Record<string, unknown>>(params: T): T;
export function bidiIsolateParams<T extends Record<string, unknown>>(params: T | null | undefined): T | null | undefined;
export function bidiIsolateParams<T extends Record<string, unknown>>(params: T | null | undefined): T | null | undefined {
  if (!params) return params;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(params)) out[key] = bidiIsolate(params[key]);
  return out as T;
}

/**
 *   {{ 'key' | translate: (params | bidiIsolate) }}
 * Pure: a new object only when `params` itself changes.
 */
@Pipe({ name: 'bidiIsolate', standalone: true })
export class BidiIsolatePipe implements PipeTransform {
  transform<T extends Record<string, unknown>>(params: T | null | undefined): T | null | undefined {
    return bidiIsolateParams(params);
  }
}
