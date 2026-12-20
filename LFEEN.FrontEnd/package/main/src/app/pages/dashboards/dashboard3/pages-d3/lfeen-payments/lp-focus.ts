import { ChangeDetectorRef } from '@angular/core';

export interface LpFocusOptions {
  /** Renders the view first when given (the app coalesces its renders, so the target may not be there yet). */
  cdr?: ChangeDetectorRef;
  /** False once the component is destroyed: nothing is rendered or focused then. */
  alive: () => boolean;
  /** The element to focus, looked up after the render. */
  target: () => HTMLElement | null | undefined;
  /** Focus already inside this element still counts as "ours" and may be moved. */
  within?: () => Element | null | undefined;
}

/**
 * BUG-4112 — puts focus on an element after an action removed or replaced the one that had it
 * (same approach as closeLimits in BUG-3753): render now, then focus in a microtask. Focus is only
 * moved when it was lost (on <body> or a node that left the page), is already on the target, or
 * is still inside `within`, so a click elsewhere while a request was on its way isn't undone.
 */
export function lpFocusAfterRender(opts: LpFocusOptions): void {
  if (!opts.alive()) return;
  opts.cdr?.detectChanges();
  Promise.resolve().then(() => {
    if (!opts.alive()) return;
    const el = opts.target();
    if (!el || !el.isConnected) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.isConnected;
    const scope = opts.within?.();
    if (lost || active === el || (!!scope && scope.contains(active))) el.focus();
  });
}
