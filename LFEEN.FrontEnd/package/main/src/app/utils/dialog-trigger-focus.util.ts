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

/**
 * True when keyboard focus has nowhere sensible to be: on <body>, or on an element that was
 * disabled or removed (Chromium moves it to <body>; other browsers may leave it on the dead element).
 * Focus the user moved somewhere else on purpose is never taken back.
 */
export function isFocusLost(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !el || el === document.body || !el.isConnected || el.hasAttribute('disabled');
}

/**
 * BUG-4237: a dialog opened from a mat-menu item gives focus back to that item when it closes,
 * but the menu is gone by then, so focus falls to <body>. Call it in `afterClosed()` with the
 * menu's ⋮ button to put focus back there. Does nothing when MatDialog already restored focus
 * somewhere sensible, or the button was removed or disabled meanwhile.
 */
export function refocusMenuTrigger(trigger: HTMLElement | null | undefined): void {
  if (isFocusLost() && trigger?.isConnected && !trigger.hasAttribute('disabled')) trigger.focus();
}

/**
 * BUG-3882: after a money action ends (confirmed, failed or stale), focus goes back to the row's
 * button, or to `fallback` (the list heading, `tabindex="-1"`) when that row was removed or stays
 * locked. Renders first so released locks and removed rows are applied, then acts only while focus
 * is lost or still parked on the heading/trigger — focus the user moved elsewhere is left alone,
 * so it is safe to call again after an async request or reload.
 */
export function refocusTriggerOr(
  trigger: HTMLElement | null,
  cdr: ChangeDetectorRef,
  fallback: HTMLElement | null | undefined,
): void {
  cdr.detectChanges();
  const active = document.activeElement;
  if (!isFocusLost() && active !== fallback && active !== trigger) return;
  if (trigger?.isConnected && !trigger.hasAttribute('disabled')) {
    trigger.focus();
    return;
  }
  if (isFocusLost()) fallback?.focus();
}

/**
 * BUG-3882: a dialog that stays open after a failed request disabled the focused confirm button
 * while it was sending, so focus fell to <body>. Renders now and, once NgModel has re-enabled its
 * controls (it does so in a Promise.then queued during this render — see chargeback-dialog,
 * BUG-3640), focuses the first selector that is present and enabled — typically the error message
 * (`tabindex="-1"`), then the confirm button.
 *
 * Focus still inside `root` is taken too: every control there was disabled while sending, so it can
 * only be the stale confirm button (Chromium moves it to <body> on its next frame, Firefox leaves
 * it in place) — either way the error has to be where the keyboard user lands.
 */
export function focusAfterRender(cdr: ChangeDetectorRef, root: HTMLElement, ...selectors: string[]): void {
  cdr.detectChanges();
  Promise.resolve().then(() => {
    if (!root.isConnected) return;
    if (!isFocusLost() && !root.contains(document.activeElement)) return;
    for (const sel of selectors) {
      const el = root.querySelector<HTMLElement>(sel);
      if (el && !el.hasAttribute('disabled')) {
        el.focus();
        return;
      }
    }
  });
}
