import { ValidatorFn } from '@angular/forms';

/**
 * Text made only of spaces counts as missing (BUG-5270, BUG-5292). It is reported as `required`,
 * so the field shows its usual "required" message without any template change.
 */
export const notBlank: ValidatorFn = (c) =>
  typeof c.value === 'string' && c.value.length > 0 && !c.value.trim() ? { required: true } : null;

/** Like Validators.minLength, but counts the text without the spaces around it (" أ " is too short). */
export const trimmedMinLength = (min: number): ValidatorFn => (c) => {
  if (typeof c.value !== 'string') return null;
  const length = c.value.trim().length;
  return length > 0 && length < min ? { minlength: { requiredLength: min, actualLength: length } } : null;
};

/** Text as it is sent to the API: without the spaces around it; anything that isn't text becomes ''. */
export const trimText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
