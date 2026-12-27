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

/** ?page= as a whole number ≥ 1 (anything else is page 1). */
export function readRiderTermsPage(v: unknown): number {
  const n = Number(v);
  return typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(n) && n > 1 ? n : 1;
}
