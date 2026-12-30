/**
 * TAS-3815: the rider terms pages' helpers. The rules and the version logic are the captain
 * terms' own (same fields, same limits, same "newest published is in force"), so those pure
 * functions are reused as they are; only the pages' address is the riders' own.
 */
export {
  checkDriverTermsBody as checkRiderTermsBody,
  currentTermsVersion,
  draftTermsVersion,
  readTermsVersion,
  sameDriverTermsBody as sameRiderTermsBody,
  termsDate,
  termsState,
  termsTime,
  termsTitle,
  trimDriverTermsBody as trimRiderTermsBody,
} from '../driver-terms/ride-driver-terms-format';
export type { RideDriverTermsFieldIssue as RideRiderTermsFieldIssue } from '../driver-terms/ride-driver-terms-format';

const SEGMENT = '/rider-terms';

/** The pages' own address (…/d3/ride/rider-terms), from any of them. */
export function riderTermsBaseUrl(url: string): string {
  const path = url.split(/[?#]/)[0];
  const i = path.indexOf(SEGMENT);
  return i >= 0 ? path.slice(0, i + SEGMENT.length) : '/d3/ride/rider-terms';
}

export interface TermsDiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
}

/**
 * The lines added and removed from one text to another (each line is a paragraph on the rider's
 * screen), by their longest common run of lines. Blank lines are left out on both sides.
 */
export function diffTermsLines(before: string, after: string): TermsDiffLine[] {
  const lines = (s: string) => s.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  const a = lines(before);
  const b = lines(after);
  const n = a.length;
  const m = b.length;
  const common: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const out: TermsDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] });
      i++;
      j++;
    } else if (common[i + 1][j] >= common[i][j + 1]) out.push({ kind: 'del', text: a[i++] });
    else out.push({ kind: 'add', text: b[j++] });
  }
  while (i < n) out.push({ kind: 'del', text: a[i++] });
  while (j < m) out.push({ kind: 'add', text: b[j++] });
  return out;
}

/** ?page= as a whole number ≥ 1 (anything else is page 1). */
export function readRiderTermsPage(v: unknown): number {
  const n = Number(v);
  return typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(n) && n > 1 ? n : 1;
}
