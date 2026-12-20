/**
 * Put in place of {{amount}} when translating a sentence, then split the result with
 * `splitAtAmount` so the template can render the amount with the riyal symbol (an icon,
 * not text) where the translation puts it. Invisible separators so it never clashes with copy.
 */
export const AMOUNT_SLOT = '\u2063amount\u2063';

export interface AmountSentence {
  before: string;
  after: string;
  /** false when the sentence has no amount (another message) — render `before` only. */
  hasAmount: boolean;
}

/**
 * Splits a translated sentence at AMOUNT_SLOT. The currency is translated as '' so the
 * icon replaces it; the space that leaves before closing punctuation is dropped
 * ("(<slot> )" → "(" + amount + ")").
 */
export function splitAtAmount(text: string): AmountSentence {
  const i = text.indexOf(AMOUNT_SLOT);
  if (i < 0) return { before: text, after: '', hasAmount: false };
  return {
    before: text.slice(0, i),
    after: text.slice(i + AMOUNT_SLOT.length).replace(/^\s+(?=[.,،؛:)\]]|$)/, ''),
    hasAmount: true,
  };
}
