import { FormControl } from '@angular/forms';
import { sanitizeNumericText } from '../../../../utils/digits.util';

/**
 * A 6-digit code input: Arabic/Persian digits become 0–9 and anything else is dropped as it
 * is typed or pasted (e.g. "123 456", "١٢٣٤٥٦"). The input carries no maxlength, so a pasted
 * code with a space isn't cut short before this runs; the slice keeps it to six digits.
 * `onEdit` runs on every edit, e.g. to clear a server error.
 * The subscription lives as long as the control, which lives with its dialog.
 */
export function sixDigitCodeControl(onEdit: () => void): FormControl<string> {
  const control = new FormControl('', { nonNullable: true });
  control.valueChanges.subscribe((value) => {
    onEdit();
    const digits = sanitizeNumericText(value).slice(0, 6);
    if (digits !== value) control.setValue(digits, { emitEvent: false });
  });
  return control;
}
