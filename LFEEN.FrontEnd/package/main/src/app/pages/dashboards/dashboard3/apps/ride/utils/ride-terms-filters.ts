import { HttpParams } from '@angular/common/http';

/**
 * TAS-4145: search, platform filter and CSV export on the terms acceptances pages (rider and
 * captain). The relay takes `search` (≤ 100 characters: the rider's name; the captain's name,
 * plate or mobile) and `platform` (ios / android / unknown = not recorded). An empty filter sends
 * nothing, so the request stays exactly what it was before.
 */

export const RIDE_TERMS_PLATFORM_FILTERS = ['ios', 'android', 'unknown'] as const;
export type RideTermsPlatformFilter = (typeof RIDE_TERMS_PLATFORM_FILTERS)[number];

/** The relay refuses a longer search (…_ACCEPTANCES_FILTER_INVALID). */
export const RIDE_TERMS_SEARCH_MAX = 100;

export interface RideTermsAcceptancesFilter {
  search?: string | null;
  platform?: RideTermsPlatformFilter | null;
}

/** A downloaded export. */
export interface RideTermsFile {
  blob: Blob;
  fileName: string;
}

/** ?q= trimmed and cut to what the relay accepts ('' when absent). */
export function readTermsSearch(v: unknown): string {
  return typeof v === 'string' ? v.trim().slice(0, RIDE_TERMS_SEARCH_MAX).trim() : '';
}

/** ?platform= when it is one the relay knows, else null (an edited link never reaches the relay). */
export function readTermsPlatform(v: unknown): RideTermsPlatformFilter | null {
  const p = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return (RIDE_TERMS_PLATFORM_FILTERS as readonly string[]).includes(p) ? (p as RideTermsPlatformFilter) : null;
}

export function hasTermsFilter(f: RideTermsAcceptancesFilter | null | undefined): boolean {
  return !!(f && (readTermsSearch(f.search) || readTermsPlatform(f.platform)));
}

/** Adds search / platform only when they carry something. */
export function withTermsFilter(params: HttpParams, f: RideTermsAcceptancesFilter | null | undefined): HttpParams {
  const search = readTermsSearch(f?.search);
  const platform = readTermsPlatform(f?.platform);
  let p = params;
  if (search) p = p.set('search', search);
  if (platform) p = p.set('platform', platform);
  return p;
}

/** The file name from Content-Disposition (filename* first), else ours (CORS may hide the header). */
export function termsFileName(contentDisposition: string | null, fallback: string): string {
  const header = contentDisposition ?? '';
  const star = /filename\*\s*=\s*(?:UTF-8'')?"?([^";]+)"?/i.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim());
    } catch {
      return star.trim();
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header)?.[1]?.trim();
  return plain || fallback;
}

/** Hands the file to the browser (as the finance reports page does). */
export function saveTermsFile(doc: Document, file: RideTermsFile): void {
  const url = URL.createObjectURL(file.blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = file.fileName;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
