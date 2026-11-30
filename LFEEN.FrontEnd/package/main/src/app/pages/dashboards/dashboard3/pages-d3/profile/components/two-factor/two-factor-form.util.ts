import { FormControl } from '@angular/forms';

/**
 * A 6-digit code input: anything that isn't a digit is dropped as it is typed or pasted
 * (e.g. "123 456"). `onEdit` runs on every edit, e.g. to clear a server error.
 * The subscription lives as long as the control, which lives with its dialog.
 */
export function sixDigitCodeControl(onEdit: () => void): FormControl<string> {
  const control = new FormControl('', { nonNullable: true });
  control.valueChanges.subscribe((value) => {
    onEdit();
    const digits = value.replace(/\D/g, '').slice(0, 6);
    if (digits !== value) control.setValue(digits, { emitEvent: false });
  });
  return control;
}
