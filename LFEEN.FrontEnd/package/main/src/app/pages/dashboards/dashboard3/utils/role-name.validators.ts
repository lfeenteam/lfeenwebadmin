import { ValidatorFn, Validators } from '@angular/forms';

/** The shortest role name accepted, counted without the spaces around it. */
export const ROLE_NAME_MIN_LENGTH = 2;

/**
 * BUG-5270: a name made only of spaces counts as missing. It is reported as `required`, so the
 * field shows the usual "role name required" message without any template change.
 */
const notBlank: ValidatorFn = (c) =>
  typeof c.value === 'string' && c.value.length > 0 && !c.value.trim() ? { required: true } : null;

/** Like Validators.minLength, but counts the name without the spaces around it (" أ " is too short). */
const trimmedMinLength = (min: number): ValidatorFn => (c) => {
  if (typeof c.value !== 'string') return null;
  const length = c.value.trim().length;
  return length > 0 && length < min ? { minlength: { requiredLength: min, actualLength: length } } : null;
};

/** The checks on the required role name (current language), for the add page and the edit dialog. */
export const roleNameValidators = (): ValidatorFn[] => [
  Validators.required, notBlank, trimmedMinLength(ROLE_NAME_MIN_LENGTH)
];

/** Text as it is sent to the API: without the spaces around it; anything that isn't text becomes ''. */
export const trimRoleText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
