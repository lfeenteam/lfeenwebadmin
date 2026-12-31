/**
 * IDs read from the URL (a shared, old or hand-edited link). Only a real GUID is kept —
 * ?accountId=abc would otherwise reach the API and come back as a 400 that Retry can't
 * get past (BUG-5315, like the dates in BUG-5272).
 */

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a GUID in the usual 8-4-4-4-12 form (any case). */
export function isGuid(v: string | null | undefined): v is string {
  return !!v && GUID_PATTERN.test(v);
}

/**
 * A GUID query param: trimmed; `null` when empty or not a GUID. `invalid` tells the
 * caller a value was there but dropped, so it can take it out of the URL.
 */
export function readGuidParam(raw: string | null | undefined): { id: string | null; invalid: boolean } {
  const v = raw?.trim() ?? '';
  if (!v) return { id: null, invalid: false };
  return isGuid(v) ? { id: v, invalid: false } : { id: null, invalid: true };
}
