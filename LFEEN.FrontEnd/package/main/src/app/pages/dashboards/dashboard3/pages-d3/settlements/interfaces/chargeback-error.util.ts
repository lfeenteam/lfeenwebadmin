/**
 * Chargeback errors (guide §1.5). The core always answers these in English, so the admin is
 * shown our own text by `errorCode` — never `message`.
 */

/** The form field an error belongs to, so the dialog can mark it. */
export type ChargebackErrorField = 'paymentNumber' | 'amount' | 'reference' | 'outcome' | null;

export interface ChargebackErrorView {
  /** Translation key of the text shown to the admin. */
  key: string;
  field: ChargebackErrorField;
  /** The chargeback changed / was resolved / is gone — reload what's on screen. */
  reload: boolean;
  /** The chargeback no longer exists — close the dialog. */
  close: boolean;
}

const BASE = 'd3.chargebacks.errors.';

const BY_CODE: Record<string, Omit<ChargebackErrorView, 'key'>> = {
  CHARGEBACK_NOT_FOUND:            { field: null,            reload: true,  close: true },
  CHARGEBACK_PAYMENT_NOT_FOUND:    { field: 'paymentNumber', reload: false, close: false },
  CHARGEBACK_DUPLICATE:            { field: 'reference',     reload: false, close: false },
  CHARGEBACK_ALREADY_RESOLVED:     { field: null,            reload: true,  close: false },
  CHARGEBACK_CHANGED:              { field: null,            reload: true,  close: false },
  CHARGEBACK_AMOUNT_INVALID:       { field: 'amount',        reload: false, close: false },
  CHARGEBACK_REFERENCE_REQUIRED:   { field: 'reference',     reload: false, close: false },
  CHARGEBACK_PAYMENT_NOT_ELIGIBLE: { field: 'paymentNumber', reload: false, close: false },
  CHARGEBACK_OUTCOME_INVALID:      { field: 'outcome',       reload: false, close: false },
  CHARGEBACK_TEXT_TOO_LONG:        { field: null,            reload: false, close: false },
};

/** `errorCode` from the body (the relay may wrap it once more under `error`). */
export function chargebackErrorCode(err: unknown): string | null {
  const body = (err as { error?: unknown })?.error as Record<string, unknown> | string | null | undefined;
  if (!body || typeof body !== 'object') return null;
  const code = body['errorCode'] ?? (body['error'] as Record<string, unknown> | undefined)?.['errorCode'] ?? body['code'];
  return typeof code === 'string' && code.trim() ? code.trim() : null;
}

export function resolveChargebackError(err: unknown): ChargebackErrorView {
  const code = chargebackErrorCode(err);
  if (code && BY_CODE[code]) return { key: BASE + code, ...BY_CODE[code] };

  const status = (err as { status?: number })?.status;
  const fallback = (key: string): ChargebackErrorView => ({ key: BASE + key, field: null, reload: false, close: false });
  if (status === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) return fallback('network');
  if (status === 403) return fallback('forbidden');
  if (code === 'VALIDATION_ERROR' || status === 400) return fallback('validation');
  // A 404 without a code is a missing route (older relay), not a missing chargeback.
  return fallback('unexpected');
}
