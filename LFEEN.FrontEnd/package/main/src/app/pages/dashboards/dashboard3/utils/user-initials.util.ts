/** Anything that is not a letter or whitespace: emoji, digits, punctuation, combining marks. */
const NON_LETTER = /[^\p{L}\s]/gu;

export interface NameInitialsOptions {
  /** Returned when the name has no letters at all (empty, digits or emoji only). */
  fallback?: string;
  /** How many letters a one-word name gives ("Ahmed" → "A" or "Ah"). */
  singleWord?: 1 | 2;
  /** Upper-case the result (Latin names only; Arabic is unchanged). */
  upper?: boolean;
}

/**
 * Avatar initials: the first letter of the first two words, split on whitespace.
 * Emoji, digits and symbols are dropped first, and letters are taken by code point
 * (never charAt / [0]), so "🏨🌙 فندق النجوم" gives "فا" and never a broken "�" (BUG-3960).
 */
export function nameInitials(
  name: string | null | undefined,
  { fallback = '—', singleWord = 2, upper = true }: NameInitialsOptions = {},
): string {
  const words = (name ?? '').replace(NON_LETTER, '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return fallback;
  const letters = words.length > 1
    ? Array.from(words[0])[0] + Array.from(words[1])[0]
    : Array.from(words[0]).slice(0, singleWord).join('');
  return upper ? letters.toUpperCase() : letters;
}

/**
 * Avatar initials for the signed-in admin — the backend sends no user image.
 * First letter of the first two words ("Hassan Maghfouri" → "HM", "حسن مغفوري" → "حم").
 */
export function userInitials(fullName: string | null | undefined): string {
  return nameInitials(fullName, { fallback: '?', singleWord: 1 });
}
