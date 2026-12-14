import { WALLET_ALLOWED_EXTENSIONS, WALLET_MAX_FILE_BYTES } from './wallet.model';

export type WalletFileRejection = 'type' | 'size' | 'count' | 'duplicate';

/** Same name, size and last-modified time = the same file picked again. */
const fileKey = (f: File): string => `${f.name}|${f.size}|${f.lastModified}`;

/**
 * The backend validates too, but rejects the whole request — checking here keeps the
 * admin's form (and already-picked files) intact instead of failing on submit.
 * `slots` = how many more files the entry can still take.
 * `existing` = files already in the list. BUG-4021: a file picked again (or twice in one
 * pick) is skipped before the slot check, so it neither takes a slot nor uploads twice.
 */
export function pickAcceptedFiles(
  incoming: File[],
  slots: number,
  existing: File[] = [],
): { accepted: File[]; rejection: WalletFileRejection | null } {
  const accepted: File[] = [];
  let rejection: WalletFileRejection | null = null;
  const seen = new Set(existing.map(fileKey));

  for (const file of incoming) {
    const name = file.name.toLowerCase();
    if (!WALLET_ALLOWED_EXTENSIONS.some(ext => name.endsWith(ext))) { rejection = 'type'; continue; }
    if (file.size > WALLET_MAX_FILE_BYTES) { rejection = 'size'; continue; }
    const key = fileKey(file);
    if (seen.has(key)) { rejection = 'duplicate'; continue; }
    if (accepted.length >= slots) { rejection = 'count'; continue; }
    seen.add(key);
    accepted.push(file);
  }
  return { accepted, rejection };
}

export const WALLET_ATTACHMENT_ACCEPT = WALLET_ALLOWED_EXTENSIONS.join(',');
