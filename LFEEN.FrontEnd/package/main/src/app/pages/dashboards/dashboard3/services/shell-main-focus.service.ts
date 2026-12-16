import { Injectable, OnDestroy, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription, filter } from 'rxjs';

const pathOf = (url: string | null): string => (url ?? '').split(/[?#]/)[0];

/**
 * Keyboard focus and the shell's <main> (BUG-4215, WCAG 2.4.1 / 2.4.3).
 *
 * - focusMain(): target of the «تخطَّ إلى المحتوى الرئيسي» link — moves focus past the
 *   sidebar and the header straight to the page content.
 * - After opening another page from a button inside the content (a table row, a card,
 *   «عرض الشكوى»), that button is removed with the old page and the browser drops focus on
 *   <body>, so Tab started again from the sidebar (~33 presses to reach the page). Focus then
 *   goes to <main>, so the next Tab is the page's first control and Shift+Tab reaches
 *   «رجوع» and the header.
 *
 * It never takes focus from something that still has it: only when focus fell to <body>.
 * So a sidebar link the admin is still on, a page that focuses its own field, or an open
 * dialog keep it. Query-only changes (tabs, filters, ?mode=) and the first page are left alone.
 * tabindex="-1" is on <main> only while it has focus, so clicking inside a page is unchanged.
 */
@Injectable()
export class ShellMainFocusService implements OnDestroy {
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private main: HTMLElement | null = null;
  private lastPath: string | null = null;
  private sub?: Subscription;
  private pending: ReturnType<typeof setTimeout> | null = null;

  attach(main: HTMLElement): void {
    this.detach();
    this.main = main;
    this.lastPath = pathOf(this.router.url);
    this.sub = this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(e => this.onNavigationEnd(e));
  }

  ngOnDestroy(): void {
    this.detach();
  }

  /** Moves focus (and the view) to the page content. Returns false when there is none. */
  focusMain(): boolean {
    const main = this.main;
    if (!main || !main.isConnected) return false;
    this.focus(main, false);
    return this.document.activeElement === main;
  }

  private onNavigationEnd(event: NavigationEnd): void {
    const path = pathOf(event.urlAfterRedirects);
    const previous = this.lastPath;
    this.lastPath = path;
    // First page, or the same page with other query params / fragment: nothing to do.
    if (event.id === 1 || previous === null || previous === path) return;
    this.cancelPending();
    // After the new page has rendered (the old one is gone by now, the new one may not be yet).
    this.pending = setTimeout(() => {
      this.pending = null;
      if (this.focusWasLost() && this.main?.isConnected) {
        // preventScroll: the shell's scroll restoration already put the scroll where it belongs.
        this.focus(this.main, true);
      }
    });
  }

  private focus(el: HTMLElement, preventScroll: boolean): void {
    if (!el.hasAttribute('tabindex')) {
      const cleanUp = () => {
        el.removeAttribute('tabindex');
        el.removeAttribute('data-route-focus');
      };
      el.setAttribute('tabindex', '-1');
      el.setAttribute('data-route-focus', '');
      el.focus({ preventScroll });
      // Couldn't take focus (e.g. inert behind the mobile drawer): leave <main> as it was.
      if (this.document.activeElement !== el) cleanUp();
      else el.addEventListener('blur', cleanUp, { once: true });
      return;
    }
    el.focus({ preventScroll });
  }

  private focusWasLost(): boolean {
    const active = this.document.activeElement;
    return !active || active === this.document.body || active === this.document.documentElement;
  }

  private cancelPending(): void {
    if (this.pending !== null) clearTimeout(this.pending);
    this.pending = null;
  }

  private detach(): void {
    this.cancelPending();
    this.sub?.unsubscribe();
    this.sub = undefined;
    this.main = null;
  }
}
