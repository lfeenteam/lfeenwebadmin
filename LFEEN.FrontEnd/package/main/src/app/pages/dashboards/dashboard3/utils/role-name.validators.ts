import { ValidatorFn, Validators } from '@angular/forms';
import { notBlank, trimmedMinLength, trimText } from './text.validators';

/** The shortest role name accepted, counted without the spaces around it. */
export const ROLE_NAME_MIN_LENGTH = 2;

/**
 * The checks on the required role name (current language), for the add page and the edit dialog.
 * BUG-5270: a name made only of spaces counts as missing; " أ " is too short.
 */
export const roleNameValidators = (): ValidatorFn[] => [
  Validators.required, notBlank, trimmedMinLength(ROLE_NAME_MIN_LENGTH)
];

/** Text as it is sent to the API: without the spaces around it; anything that isn't text becomes ''. */
export const trimRoleText = trimText;
