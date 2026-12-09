/**
 * Longest list search the API accepts — past it the list endpoints answer 400 VALIDATION_ERROR
 * ("نص البحث يجب ألا يزيد عن 100 حرف"), which the pages would show as a connection error (BUG-3634).
 */
export const ADMIN_SEARCH_MAX_LENGTH = 100;

/** The typed / pasted search cut to what the API accepts (`maxlength` doesn't cover values set from code). */
export function clampSearch(value: string | null | undefined): string {
  return (value ?? '').slice(0, ADMIN_SEARCH_MAX_LENGTH);
}

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits as Latin 0-9 — "٠٥٠" searches like "050". */
export function toLatinDigits(value: string): string {
  // U+0660..U+0669 and U+06F0..U+06F9: the low nibble is the digit.
  return value.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 0xf));
}

/**
 * Characters that carry no letters for a search: invisible format marks (RLM / LRM / ZWJ …,
 * often pasted along with Arabic text), emoji and their variation selectors, and tatweel «ـ».
 * The database collation gives them no weight, so a query made only of them would match
 * every row (TAS-2999) — they're dropped before anything is sent or matched.
 */
const WEIGHTLESS = /[\p{Cf}\p{Extended_Pictographic}\u{FE00}-\u{FE0F}\u{1F3FB}-\u{1F3FF}ـ]/gu;

/**
 * The query as it goes to the server: Latin digits, no weightless characters, single spaces,
 * trimmed. Empty when nothing searchable is left.
 */
export function cleanSearchQuery(value: string | null | undefined): string {
  return toLatinDigits(value ?? '')
    .replace(WEIGHTLESS, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A form of the text for matching only: lower case, Latin digits, no tashkeel / tatweel, and
 * the letters people type interchangeably folded together (أ إ آ ٱ → ا, ة → ه, ى → ي,
 * ؤ → و, ئ → ي), so «احمد» finds «أحمد».
 */
export function normalizeSearchText(value: string | null | undefined): string {
  return toLatinDigits(value ?? '')
    .replace(WEIGHTLESS, '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '') // tashkeel, superscript alef, tatweel
    .replace(/[آأإٱ]/g, 'ا') // آ أ إ ٱ → ا
    .replace(/ة/g, 'ه') // ة → ه
    .replace(/ى/g, 'ي') // ى → ي
    .replace(/ؤ/g, 'و') // ؤ → و
    .replace(/ئ/g, 'ي') // ئ → ي
    .replace(/\s+/g, ' ')
    .trim();
}

export interface TextPart {
  text: string;
  hit: boolean;
}

/**
 * Splits `text` around the first match of `query`, matched the same loose way as the search
 * («احمد» marks «أحمد», «٠٥٠» marks «050»), so the panel can bold what was found.
 */
export function highlightParts(text: string, query: string): TextPart[] {
  const q = normalizeSearchText(query);
  if (!q || !text) return [{ text, hit: false }];
  // The normalized text, and for each of its characters the original index it came from.
  let norm = '';
  const origin: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = /\s/.test(text[i]) ? (norm.endsWith(' ') || !norm ? '' : ' ') : normalizeSearchText(text[i]);
    for (const c of ch) { norm += c; origin.push(i); }
  }
  const at = norm.indexOf(q);
  if (at < 0) return [{ text, hit: false }];
  const start = origin[at];
  const end = origin[at + q.length - 1] + 1;
  return [
    { text: text.slice(0, start), hit: false },
    { text: text.slice(start, end), hit: true },
    { text: text.slice(end), hit: false },
  ].filter(p => p.text);
}
