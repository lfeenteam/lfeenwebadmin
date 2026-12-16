import { ChangeDetectorRef } from '@angular/core';
import { isFocusLost } from './dialog-trigger-focus.util';

/** What appFieldError marks while a field has an error. */
const INVALID_SELECTOR = '[aria-invalid="true"]';
/** Inside a marked group (a radiogroup, a fieldset): the control that takes the Tab stop. */
const FOCUSABLE_SELECTOR = '[tabindex="0"], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])';

/**
 * BUG-4210: after a submit is refused by the form's own checks, move focus to the first field
 * that appFieldError marked invalid, so a screen reader reads its label and — through
 * aria-describedby — the reason. Without it the confirm button just seems to do nothing.
 *
 * Renders first (the marks are set during change detection), then focuses on the next microtask.
 * Like focusAfterRender, focus the user already moved outside `root` is left alone; a hidden or
 * disabled field is skipped. Returns nothing: when no field is marked, focus stays where it is.
 */
export function focusFirstInvalid(
  cdr: ChangeDetectorRef,
  root: HTMLElement,
  options: { preventScroll?: boolean } = {},
): void {
  cdr.detectChanges();
  Promise.resolve().then(() => {
    if (!root.isConnected) return;
    if (!isFocusLost() && !root.contains(document.activeElement)) return;
    const field = Array.from(root.querySelectorAll<HTMLElement>(INVALID_SELECTOR))
      .find(el => el.getClientRects().length > 0 && !el.hasAttribute('disabled'));
    if (!field) return;
    const target = field.tabIndex >= 0 ? field : field.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    target?.focus({ preventScroll: !!options.preventScroll });
  });
}
