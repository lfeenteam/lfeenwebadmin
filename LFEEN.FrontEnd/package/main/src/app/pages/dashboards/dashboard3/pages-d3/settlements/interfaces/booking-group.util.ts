/**
 * BUG-4114: a payment shared by a group of bookings carries every booking number of the group
 * (`groupBookingNumbers`, the line's own `bookingNumber` is the first). Shown only when it names
 * more than one booking — null / one number = an ordinary line, unchanged.
 */
export function groupBookingNumbersOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const numbers = [...new Set(value.map(v => (v == null ? '' : String(v).trim())).filter(Boolean))];
  return numbers.length > 1 ? numbers : null;
}
