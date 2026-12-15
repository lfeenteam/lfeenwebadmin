import { ParamMap, Params } from '@angular/router';
import { OfferTriggerType } from './interfaces/platform-offer.model';

/**
 * BUG-4081: the offers list filters as they live in the URL, so Back from an offer lands on
 * the same list (like the merchants and payments lists). Values the list doesn't know are
 * dropped, never sent to the API.
 */
export interface OffersListState {
  status: string;
  trigger: OfferTriggerType | '';
  search: string;
  min?: number;
  max?: number;
  page: number;
}

export const OFFER_STATUS_FILTERS = ['active', 'scheduled', 'expired', 'inactive'] as const;
const TRIGGERS: readonly OfferTriggerType[] = ['Coupon', 'Automatic'];

function readNumber(q: ParamMap, key: string): number | undefined {
  const raw = q.get(key)?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function hasNumber(v: number | null | undefined): v is number {
  return v !== undefined && v !== null && Number.isFinite(v);
}

export function readOffersListState(q: ParamMap): OffersListState {
  const status = q.get('status') ?? '';
  const trigger = q.get('trigger') ?? '';
  // A fraction, negative or non-number page would reach the API as an invalid pageNumber.
  const page = Number(q.get('page'));
  return {
    status: (OFFER_STATUS_FILTERS as readonly string[]).includes(status) ? status : '',
    trigger: (TRIGGERS as readonly string[]).includes(trigger) ? (trigger as OfferTriggerType) : '',
    search: q.get('search') ?? '',
    min: readNumber(q, 'min'),
    max: readNumber(q, 'max'),
    page: Number.isInteger(page) && page >= 1 ? Math.min(100000, page) : 1,
  };
}

/** Query params for the state; empty values are null so they leave the URL. */
export function offersListParams(s: OffersListState): Params {
  return {
    status: s.status || null,
    trigger: s.trigger || null,
    search: s.search.trim() || null,
    min: hasNumber(s.min) ? s.min : null,
    max: hasNumber(s.max) ? s.max : null,
    page: s.page > 1 ? s.page : null,
  };
}

/** Same key = same list, so the list's own URL write doesn't load it a second time. */
export function offersListKey(s: OffersListState): string {
  return JSON.stringify([
    s.status,
    s.trigger,
    s.search.trim(),
    hasNumber(s.min) ? s.min : null,
    hasNumber(s.max) ? s.max : null,
    s.page,
  ]);
}
