import { ParamMap, Params } from '@angular/router';
import { LpListQuery, isIsoDate } from '../lfeen-payments.model';

/**
 * The filters of a v2 list (contract §6.3) as they live in the URL, so Back from a detail
 * page lands on the same list. Values the list doesn't know are dropped, never sent.
 */
export interface LpListState {
  page: number;
  search: string;
  status: string[];
  client: string;
  merchant: string;
  from: string;
  to: string;
  /** One extra single-value filter (channel / type), keyed by the list. */
  extra: string;
}

export const EMPTY_LIST_STATE: LpListState = { page: 1, search: '', status: [], client: '', merchant: '', from: '', to: '', extra: '' };

export function readListState(q: ParamMap, allowedStatus: readonly string[], extraKey?: string, allowedExtra?: readonly string[]): LpListState {
  const status = (q.get('status') ?? '').split(',').map(s => s.trim()).filter(s => allowedStatus.includes(s));
  let from = q.get('from') ?? '';
  let to = q.get('to') ?? '';
  if (!isIsoDate(from)) from = '';
  if (!isIsoDate(to)) to = '';
  if (from && to && to < from) [from, to] = [to, from];
  const extraRaw = extraKey ? q.get(extraKey) ?? '' : '';
  // A fraction, negative or non-number page would reach the API as an invalid pageNumber.
  const page = Number(q.get('page'));
  return {
    page: Number.isInteger(page) && page >= 1 ? Math.min(100000, page) : 1,
    search: q.get('search') ?? '',
    status: [...new Set(status)],
    client: q.get('client') ?? '',
    merchant: q.get('merchant') ?? '',
    from,
    to,
    extra: !extraKey ? '' : allowedExtra ? (allowedExtra.includes(extraRaw) ? extraRaw : '') : extraRaw,
  };
}

export function listStateParams(s: LpListState, extraKey?: string): Params {
  return {
    page: s.page > 1 ? s.page : null,
    search: s.search.trim() || null,
    status: s.status.length ? s.status.join(',') : null,
    client: s.client || null,
    merchant: s.merchant || null,
    from: s.from || null,
    to: s.to || null,
    ...(extraKey ? { [extraKey]: s.extra || null } : {}),
  };
}

export function listStateKey(s: LpListState): string {
  return JSON.stringify([s.page, s.search.trim(), s.status, s.client, s.merchant, s.from, s.to, s.extra]);
}

export function listQuery(s: LpListState): LpListQuery {
  return {
    pageNumber: s.page,
    search: s.search,
    status: s.status,
    client: s.client || null,
    merchant: s.merchant || null,
    from: s.from || null,
    to: s.to || null,
  };
}

export function hasListFilters(s: LpListState): boolean {
  return !!(s.search.trim() || s.status.length || s.client || s.merchant || s.from || s.to || s.extra);
}
