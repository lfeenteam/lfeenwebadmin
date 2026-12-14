import { Injectable, inject } from '@angular/core';
import { LocationStrategy } from '@angular/common';
import { NavigationExtras, Router, UrlTree } from '@angular/router';

/**
 * True for the gestures a browser uses to open a link in a new tab: Ctrl/⌘+click or a
 * middle click (BUG-4026). A plain click, a keyboard Enter and a right click are not.
 */
export function isNewTabGesture(event?: Event | null): boolean {
  if (!(event instanceof MouseEvent)) return false;
  return event.button === 1 || (event.button === 0 && (event.ctrlKey || event.metaKey));
}

/** What a row activation did, so a caller can skip work meant only for an in-place open. */
export type RowOpenResult = 'same-tab' | 'new-tab' | 'ignored';

/**
 * Opens a list row's detail page the way a real link would (BUG-4026): a plain click
 * navigates in place as before; Ctrl/⌘+click or a middle click opens the page in a new tab,
 * keeping the current language. Rows bind it on (click) and (auxclick); a row may also hold
 * an `<a [href]="rowLinks.href(...)">` so the right-click menu offers "Open link in new tab".
 */
@Injectable({ providedIn: 'root' })
export class RowLinkService {
  private router = inject(Router);
  private locationStrategy = inject(LocationStrategy);

  /** The address to put in an href, e.g. "#/ar/d3/platform-offers/2". */
  href(target: UrlTree | string): string {
    const url = typeof target === 'string' ? target : this.router.serializeUrl(target);
    return this.locationStrategy.prepareExternalUrl(url);
  }

  /**
   * Handles a row's click/auxclick/Enter. `target` is what the row used to navigate to;
   * `extras` are applied as before for an in-place open (e.g. `state`).
   */
  open(target: UrlTree, event?: Event | null, extras?: NavigationExtras): RowOpenResult {
    // auxclick also fires for the right button (and back/forward): never navigate on those.
    if (event instanceof MouseEvent && event.button > 1) return 'ignored';

    const fromLink = !!(event?.target as Element | null)?.closest?.('a[href]');
    if (isNewTabGesture(event)) {
      // On the row's own link the browser opens the href itself; don't open a second tab.
      if (!fromLink) window.open(this.href(target), '_blank', 'noopener');
      return 'new-tab';
    }
    // A plain click on the row's link: navigate through the router, not the raw href.
    if (fromLink) event?.preventDefault();
    this.router.navigateByUrl(target, extras);
    return 'same-tab';
  }
}
