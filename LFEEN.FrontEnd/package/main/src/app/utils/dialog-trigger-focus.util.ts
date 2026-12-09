import { ChangeDetectorRef } from '@angular/core';

/**
 * The element that is opening a dialog — call it before the dialog opens.
 *
 * Use with `restoreFocus: false` when the trigger is disabled while its dialog is open (a row
 * locked by a busy flag): MatDialog restores focus before `afterClosed()` emits, so it would land
 * on a still-disabled button and fall back to <body> (BUG-3608).
 */
export function captureDialogTrigger(): HTMLElement | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && el !== document.body ? el : null;
}

/** Focuses the trigger again once the caller has released its lock; skipped if it is gone or still disabled. */
export function refocusDialogTrigger(trigger: HTMLElement | null, cdr: ChangeDetectorRef): void {
  if (!trigger) return;
  cdr.detectChanges(); // apply the released lock so the button is enabled again
  if (trigger.isConnected && !trigger.hasAttribute('disabled')) trigger.focus();
}
