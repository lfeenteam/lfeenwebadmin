import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import {
  PAYOUT_BLOCK_CODES,
  PAYOUT_IBAN_MISMATCH_CODE,
  PAYOUT_STATUS_CONFLICT_CODE,
  PayoutBlockKind,
  RELEASE_HOLD_SAME_ADMIN_CODE,
} from './settlement.model';

/**
 * Settlement errors come in several shapes: a localized validation payload, an
 * untranslated English message forwarded from the core system, and a 502 for
 * infra failures. Known backend messages are mapped to our own translations;
 * anything else falls back to the server text.
 */
export function resolveSettlementError(err: unknown, translate: TranslateService): string {
  const e = err as HttpErrorResponse;
  const t = (key: string) => translate.instant(`d3.settlements.errors.${key}`);
  const message: string = typeof e?.error?.message === 'string' ? e.error.message : '';

  // BUG-1482 blocks arrive already localized (ar/en) — shown exactly as the server sent them.
  const block = payoutBlockOf(err);
  if (block) return block.message || t(`block.${block.kind}`);

  if (isReceiptRequiredError(err)) return t('receiptRequired');
  if (isReleaseHoldSameAdminError(err)) return t('releaseHoldSameAdmin');
  // BUG-4183: matched by errorCode whatever the HTTP status (400 or 409) and the message language.
  if (settlementErrorCode(err) === PAYOUT_IBAN_MISMATCH_CODE) return t('ibanMismatch');
  if (settlementErrorCode(err) === PAYOUT_STATUS_CONFLICT_CODE) return t('stale');

  const transport = transportErrorMessage(err, translate);
  if (transport) return transport;
  if (!e?.status || e.status >= 500) return t('network');
  if (e.status === 403) return t('forbidden');
  if (e.status === 404) return t('notFound');
  // 409 has two known causes; an unrecognised one shows the server text rather
  // than a "stale" message that may not be what actually happened.
  if (e.status === 409) {
    if (isIbanMismatchError(err)) return t('ibanMismatch');
    if (message.toLowerCase().includes('can only execute from')) return t('stale');
    return message || t('stale');
  }

  if (e.status === 400) {
    const lower = message.toLowerCase();
    if (lower.includes('no bank account')) return t('noBankAccount');
    if (lower.includes('cannot exceed')) return t('amountExceeds');
    if (lower.includes('partialreason is required')) return t('partialReasonRequired');
    const fieldErrors = e.error?.errors;
    if (Array.isArray(fieldErrors) && fieldErrors.length) {
      const joined = fieldErrors.map((f: { message?: string }) => f?.message).filter(Boolean).join(' - ');
      if (joined) return joined;
    }
    if (message) return message;
  }

  return t('generic');
}

/** `errorCode` (or `code`) from the body, upper-cased; the relay may wrap it once more under `error`. */
export function settlementErrorCode(err: unknown): string {
  const body = (err as HttpErrorResponse)?.error;
  const code = body?.errorCode ?? body?.code ?? body?.error?.errorCode;
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

/**
 * Execute refused because confirmedIban no longer matches the IBAN on file — the host changed it
 * after the dialog was opened. Identified by PAYOUT_IBAN_MISMATCH (BUG-4183); the English
 * "confirmedIban" text check stays only for a core that still answers with the generic CONFLICT code.
 */
export function isIbanMismatchError(err: unknown): boolean {
  if (settlementErrorCode(err) === PAYOUT_IBAN_MISMATCH_CODE) return true;
  const e = err as HttpErrorResponse;
  const message: string = typeof e?.error?.message === 'string' ? e.error.message : '';
  return e?.status === 409 && message.toLowerCase().includes('confirmediban');
}

/** 400 on execute: the backend has no receipt on file for this payout, so nothing was executed. */
export function isReceiptRequiredError(err: unknown): boolean {
  const body = (err as HttpErrorResponse)?.error;
  return String(body?.errorCode ?? body?.code ?? '').toUpperCase() === 'RECEIPT_REQUIRED';
}

/** BUG-3879: 400 on release-hold — the admin who held the payout can't release it (four-eyes rule). */
export function isReleaseHoldSameAdminError(err: unknown): boolean {
  const body = (err as HttpErrorResponse)?.error;
  return String(body?.errorCode ?? body?.code ?? '').toUpperCase() === RELEASE_HOLD_SAME_ADMIN_CODE;
}

/**
 * The payout already moved on (someone else acted, or a retried request landed): PAYOUT_STATUS_CONFLICT
 * at any HTTP status (BUG-4183), or any other 409 that isn't an IBAN mismatch or a block.
 */
export function isStaleStateError(err: unknown): boolean {
  if (settlementErrorCode(err) === PAYOUT_STATUS_CONFLICT_CODE) return true;
  return (err as HttpErrorResponse)?.status === 409 && !isIbanMismatchError(err) && !payoutBlockOf(err);
}

export interface PayoutBlock {
  kind: PayoutBlockKind;
  /** Server text, already in the admin's language. */
  message: string;
}

/** Execute/retry refused by a BUG-1482 rule (needs recalculation, refund in progress, merchant debt). */
export function payoutBlockOf(err: unknown): PayoutBlock | null {
  const body = (err as HttpErrorResponse)?.error;
  const code: string = String(body?.errorCode ?? body?.code ?? '').toUpperCase();
  const kind = (Object.keys(PAYOUT_BLOCK_CODES) as PayoutBlockKind[]).find(k => PAYOUT_BLOCK_CODES[k] === code);
  if (!kind) return null;
  return { kind, message: typeof body?.message === 'string' ? body.message.trim() : '' };
}
