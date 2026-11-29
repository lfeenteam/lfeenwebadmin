/**
 * Arabic-Indic (٠–٩) and Persian (۰–۹) digits → 0–9; everything else is kept.
 * An Arabic keyboard types the former, and `<input type="number">` drops them (BUG-2958).
 */
export function toLatinDigits(value: unknown): string {
  return String(value ?? '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
}

/**
 * What a numeric field keeps of what was typed or pasted: Latin digits only, plus — when
 * `decimal` — the first decimal mark (the Arabic «٫» counts as one). Thousands separators,
 * spaces, signs and letters are dropped. It works on any prefix of the text the same way,
 * so the caret can be put back after the text is rewritten.
 */
export function sanitizeNumericText(value: unknown, decimal = false): string {
  const latin = toLatinDigits(value).replace(/٫/g, '.');
  if (!decimal) return latin.replace(/\D/g, '');
  let seenDot = false;
  let out = '';
  for (const ch of latin) {
    if (ch >= '0' && ch <= '9') out += ch;
    else if (ch === '.' && !seenDot) { out += ch; seenDot = true; }
  }
  return out;
}

/** The number a sanitized numeric text stands for: null when empty or just ".". */
export function parseNumericText(text: string): number | null {
  if (!text || text === '.') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}
