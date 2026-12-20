import { AbstractControl, ValidationErrors, Validators } from '@angular/forms';

/**
 * Angular's `Validators.email` plus a dot in the domain, as the backend asks (BUG-3732).
 * `Validators.email` follows the WHATWG rule, which accepts `a@b`; the server then rejects
 * it as wrong credentials. Everything `Validators.email` already rejects stays rejected,
 * and the error key is the same (`email`), so existing messages keep working.
 */
export function emailWithDomainValidator(control: AbstractControl): ValidationErrors | null {
  const base = Validators.email(control);
  if (base) return base;
  const value = control.value;
  if (value === null || value === undefined || value === '') return null;
  const domain = String(value).split('@')[1] ?? '';
  return domain.includes('.') ? null : { email: true };
}
