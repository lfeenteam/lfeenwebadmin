import { Injectable, NgZone, OnDestroy, inject } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subscription } from 'rxjs';

/** How many URLs keep a remembered position (oldest dropped first). */
const MAX_ENTRIES = 50;
/** Give up waiting for a page's data after this long. */
const RESTORE_TIMEOUT_MS = 4000;
/** The content must stop growing this long before the restore is considered done. */
const SETTLE_MS = 400;
/** Any of these on the scroller means the admin is scrolling themselves: stop restoring. */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;

/**
 * Scroll restoration for the d3 shell (BUG-3973).
 *
 * The router's withInMemoryScrolling only saves and restores the window's scroll, but in
 * the d3 shell the window never scrolls: main.page-content does. So back/forward always
 * landed at the top of long lists. This keeps main.page-content's scrollTop per URL and:
 * - Back/forward (popstate/hashchange): restores the URL's position once the page's data
 *   has rendered enough height to reach it.
 * - A new navigation to another page: starts at the top.
 * - A query-only change on the same page (tab switch, ?section=): leaves scroll alone.
 *
 * Provided by AppDashboard3Component (one per shell), which hands it the scroller.
 */
@Injectable()
export class ShellScrollRestorationService implements OnDestroy {
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);

  private readonly positions = new Map<string, number>();
  private scroller: HTMLElement | null = null;
  private sub?: Subscription;
  private currentUrl = '';
  private historyNavigation = false;
  private stopRestore: (() => void) | null = null;

  attach(scroller: HTMLElement): void {
    this.detach();
    this.scroller = scroller;
    this.currentUrl = this.router.url;
    this.sub = this.router.events.subscribe(event => {
      if (event instanceof NavigationStart) {
        this.cancelRestore();
        this.save();
        // 'popstate' / 'hashchange' = browser back/forward (or an edited hash): restore.
        this.historyNavigation = event.navigationTrigger !== 'imperative';
      } else if (event instanceof NavigationEnd) {
        this.onNavigationEnd(event.urlAfterRedirects);
      }
    });
  }

  ngOnDestroy(): void {
    this.detach();
  }

  /**
   * Back to the top of the shell's scroller (BUG-4049): a list's page change keeps the
   * pager mounted and focused (BUG-3046), so the browser's scroll anchoring would otherwise
   * hold the view at the bottom while the new page's first rows sit above the screen.
   * Called when the page changes; focus stays where it is.
   */
  scrollToTop(): void {
    this.cancelRestore();
    if (this.scroller) this.scroller.scrollTop = 0;
  }

  private detach(): void {
    this.cancelRestore();
    this.sub?.unsubscribe();
    this.sub = undefined;
    this.scroller = null;
  }

  private save(): void {
    if (!this.scroller || !this.currentUrl) return;
    this.positions.delete(this.currentUrl);
    this.positions.set(this.currentUrl, this.scroller.scrollTop);
    if (this.positions.size > MAX_ENTRIES) {
      this.positions.delete(this.positions.keys().next().value as string);
    }
  }

  private onNavigationEnd(url: string): void {
    const previousUrl = this.currentUrl;
    this.currentUrl = url;
    const scroller = this.scroller;
    // Same page with other query params (tab, section, filters): not a page change.
    if (!scroller || pathOf(previousUrl) === pathOf(url)) return;

    const target = this.historyNavigation ? this.positions.get(url) ?? 0 : 0;
    scroller.scrollTop = 0;
    if (target > 0) this.restore(scroller, target);
  }

  /**
   * The list is fetched again after back, so the content is short at first. Each frame, scroll
   * to the target as soon as the content is tall enough, and keep it there until the height
   * settles (skeletons swapped for rows). Stops on timeout, a new navigation or user input.
   */
  private restore(scroller: HTMLElement, target: number): void {
    this.zone.runOutsideAngular(() => {
      const start = Date.now();
      let lastHeight = -1;
      let stableSince = start;
      let frame = 0;

      const stop = () => {
        cancelAnimationFrame(frame);
        USER_SCROLL_EVENTS.forEach(type => scroller.removeEventListener(type, stop));
        if (this.stopRestore === stop) this.stopRestore = null;
      };

      const tick = () => {
        const now = Date.now();
        const height = scroller.scrollHeight;
        if (height !== lastHeight) {
          lastHeight = height;
          stableSince = now;
        }
        const reachable = height - scroller.clientHeight >= target;
        if (reachable && Math.abs(scroller.scrollTop - target) > 1) scroller.scrollTop = target;

        if (reachable && now - stableSince >= SETTLE_MS) return stop();
        if (now - start >= RESTORE_TIMEOUT_MS) {
          // The list got shorter (rows removed): go as far down as it now allows.
          if (!reachable) scroller.scrollTop = target;
          return stop();
        }
        frame = requestAnimationFrame(tick);
      };

      USER_SCROLL_EVENTS.forEach(type => scroller.addEventListener(type, stop, { passive: true }));
      this.stopRestore = stop;
      tick();
    });
  }

  private cancelRestore(): void {
    this.stopRestore?.();
    this.stopRestore = null;
  }
}

function pathOf(url: string): string {
  return url.split(/[?#]/)[0];
}
