import { ValidatorFn } from '@angular/forms';

const isEmpty = (v: unknown) => v === null || v === undefined || v === '';

/** Rejects fractions such as 1.5 for fields the API binds as int. */
export const wholeNumberValidator: ValidatorFn = (c) =>
  isEmpty(c.value) || Number.isInteger(Number(c.value)) ? null : { wholeNumber: true };

/**
 * true when `value` has at most `places` decimal places (1.25 → 2, 1.125 → 3). Compares after
 * scaling with a small tolerance rather than counting characters, so binary float noise
 * (0.1 + 0.2) and exponent forms (1e-7) are judged by their real value.
 */
export function hasAtMostDecimals(value: number, places: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * 10 ** places;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/**
 * Rejects more decimal places than the column stores (it would round silently otherwise).
 * Returns `{ maxDecimals: { places } }`; empty or non-numeric values are left to other validators.
 */
export function maxDecimalsValidator(places: number): ValidatorFn {
  return (c) => {
    if (isEmpty(c.value)) return null;
    const n = Number(c.value);
    return !Number.isFinite(n) || hasAtMostDecimals(n, places) ? null : { maxDecimals: { places } };
  };
}

/** Like Validators.max, but returns `{ maxValue: { max } }` to match the forms' error keys. */
export function maxValueValidator(max: number): ValidatorFn {
  return (c) => (isEmpty(c.value) || !(Number(c.value) > max) ? null : { maxValue: { max } });
}
