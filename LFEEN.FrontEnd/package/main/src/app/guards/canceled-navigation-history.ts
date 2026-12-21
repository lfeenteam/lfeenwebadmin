import { EnvironmentProviders, Injectable, inject, provideAppInitializer } from '@angular/core';
import { Location } from '@angular/common';
import {
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  Router,
  withRouterConfig,
} from '@angular/router';

/**
 * Back/forward that a guard refuses ("leave without saving?" → stay) puts the browser back on the
 * entry it came from with history.go(), instead of overwriting the entry it moved to. With the
 * default 'replace', the list page's entry was overwritten with the form's URL, so the next back +
 * "leave" skipped the list (BUG-4568).
 */
export const canceledNavigationHistoryConfig = withRouterConfig({ canceledNavigationResolution: 'computed' });

/** Key the router keeps its page position under in history.state ('computed' mode). */
const PAGE_ID = 'ɵrouterPageId';

/**
 * 'computed' can only move back to an entry the router numbered. An entry it didn't number (a hash
 * typed in the address bar, or one saved before this setting) leaves the refused URL in the address
 * bar while the page stays. For those only, put the current page's URL back — what 'replace' did.
 */
@Injectable({ providedIn: 'root' })
export class CanceledNavigationUrlSync {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  /** The router's position of the page on screen (it starts at 0, like the router's). */
  private currentPageId = 0;
  private lastSuccessfulId = -1;

  start(): void {
    // Router events arrive after the router has handled them (its own history restore included).
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationEnd) {
        this.lastSuccessfulId = e.id;
        this.currentPageId = this.browserPageId();
      } else if (
        e instanceof NavigationCancel &&
        (e.code === NavigationCancellationCode.GuardRejected ||
          e.code === NavigationCancellationCode.NoDataFromResolver)
      ) {
        this.restoreUnnumberedEntry();
      }
    });
  }

  private browserPageId(): number {
    const id = (this.location.getState() as Record<string, unknown> | null)?.[PAGE_ID];
    return typeof id === 'number' ? id : this.currentPageId;
  }

  private restoreUnnumberedEntry(): void {
    // A different position means the router is already moving back with history.go().
    if (this.browserPageId() !== this.currentPageId) return;
    const pageUrl = this.router.url;
    if (this.router.serializeUrl(this.router.parseUrl(this.location.path())) === pageUrl) return;
    const state = (this.location.getState() as Record<string, unknown> | null) ?? {};
    this.location.replaceState(pageUrl, '', {
      ...state,
      navigationId: this.lastSuccessfulId,
      [PAGE_ID]: this.currentPageId,
    });
  }
}

export function provideCanceledNavigationUrlSync(): EnvironmentProviders {
  return provideAppInitializer(() => inject(CanceledNavigationUrlSync).start());
}
