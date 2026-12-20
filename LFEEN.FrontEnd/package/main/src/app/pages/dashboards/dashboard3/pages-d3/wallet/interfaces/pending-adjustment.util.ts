import { WalletPendingAdjustment } from './wallet.model';

// What a reviewer needs from a pending wallet adjustment before deciding on it (BUG-4132).

export interface PendingAttachmentView {
  /** The file's name, or '' when the API sent none (the caller shows "Attachment n"). */
  fileName: string;
  url: string;
  isPdf: boolean;
  /** e.g. "120 KB", or null when the size is unknown. */
  sizeText: string | null;
}

export interface PendingBalanceView {
  /** Live balance when the list was read; null when the API didn't send it. */
  current: number | null;
  /** Balance once applied; null when it can't be known. */
  after: number | null;
  /** A debit larger than the balance — approving it is refused. */
  insufficient: boolean;
}

/** Same rounding as the wallet page's attachment menu. */
export function formatFileSize(bytes: number | null | undefined): string | null {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/**
 * The merchant's trade name in the page language, else in the other one; null when the API
 * sent neither (then the caller falls back to the account id).
 */
export function pendingMerchantName(item: WalletPendingAdjustment, lang: string): string | null {
  const ar = item.merchantNameAr?.trim() || '';
  const en = item.merchantNameEn?.trim() || '';
  return (lang === 'en' ? en || ar : ar || en) || null;
}

/** The first 8 characters of the account id — kept next to the name, so two merchants never look alike. */
export function shortAccountId(accountId: string | null | undefined): string {
  const id = accountId?.trim() ?? '';
  return id ? `${id.slice(0, 8)}…` : '';
}

/** Only attachments that can be opened (with a link). */
export function pendingAttachments(item: WalletPendingAdjustment): PendingAttachmentView[] {
  if (!Array.isArray(item.attachments)) return [];
  return item.attachments
    .filter(a => !!a && typeof a.url === 'string' && a.url.trim() !== '')
    .map(a => {
      const fileName = a.fileName?.trim() || '';
      const type = (a.contentType ?? '').toLowerCase();
      return {
        fileName,
        url: a.url!.trim(),
        isPdf: type === 'application/pdf' || /\.pdf$/i.test(fileName),
        sizeText: formatFileSize(a.size),
      };
    });
}

/**
 * How many attachments the request has: the links when the API sends them, otherwise the older
 * `attachmentCount` (an API without BUG-4132 — shown as a count that can't be opened).
 */
export function pendingAttachmentCount(item: WalletPendingAdjustment): number {
  if (Array.isArray(item.attachments)) return item.attachments.length;
  return Math.max(0, Number(item.attachmentCount) || 0);
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * The server's balance fields. When it doesn't say whether the balance is enough, the same rule
 * the server applies on approve is used: a debit that leaves the balance below zero.
 */
export function pendingBalance(item: WalletPendingAdjustment): PendingBalanceView {
  const amount = Number(item.amount) || 0;
  const current = toNumber(item.currentBalance);
  const after = toNumber(item.balanceAfter) ?? (current !== null ? current + amount : null);
  const insufficient = typeof item.insufficientBalance === 'boolean'
    ? item.insufficientBalance
    : amount < 0 && after !== null && after < 0;
  return { current, after, insufficient };
}
