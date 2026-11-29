import { Directive, ElementRef, Input, forwardRef, inject } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { parseNumericText, sanitizeNumericText } from '../utils/digits.util';

/**
 * A number field that also accepts Arabic-Indic digits (BUG-2958).
 *
 * `<input type="number">` throws away «١٤» (typed or pasted) and reports an empty value,
 * so these fields are plain text inputs instead: every keystroke/paste is rewritten to
 * Latin digits (and one decimal mark in decimal mode), and the model gets a number —
 * or null when the field is empty — exactly like Angular's number accessor did, so the
 * existing validators keep working on the converted value.
 *
 * Usage (ngModel or formControlName):
 *   <input type="text" inputmode="numeric" dir="ltr" appNumericInput [(ngModel)]="days" />
 *   <input type="text" inputmode="decimal" dir="ltr" appNumericInput="decimal" formControlName="price" />
 */
@Directive({
  selector: 'input[appNumericInput]',
  standalone: true,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => NumericInputDirective), multi: true }],
  host: {
    autocomplete: 'off',
    '(input)': 'handleInput($event)',
    '(compositionend)': 'handleInput($event)',
    '(blur)': 'onTouched()',
  },
})
export class NumericInputDirective implements ControlValueAccessor {
  /** 'decimal' keeps one decimal mark; anything else (the default) allows whole numbers only. */
  @Input('appNumericInput') mode: 'integer' | 'decimal' | '' = 'integer';

  private el: HTMLInputElement = inject(ElementRef<HTMLInputElement>).nativeElement;
  private onChange: (value: number | null) => void = () => {};
  onTouched: () => void = () => {};

  private get decimal(): boolean {
    return this.mode === 'decimal';
  }

  handleInput(event: Event): void {
    // Wait for an IME to finish its word; compositionend runs this again.
    if ((event as InputEvent).isComposing) return;
    const raw = this.el.value;
    const text = sanitizeNumericText(raw, this.decimal);
    if (text !== raw) {
      const caret = this.el.selectionStart;
      this.el.value = text;
      if (caret !== null && document.activeElement === this.el) {
        const pos = sanitizeNumericText(raw.slice(0, caret), this.decimal).length;
        this.el.setSelectionRange(pos, pos);
      }
    }
    this.onChange(parseNumericText(text));
  }

  writeValue(value: unknown): void {
    this.el.value = value === null || value === undefined || value === ''
      ? ''
      : sanitizeNumericText(value, this.decimal);
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.el.disabled = disabled;
  }
}
