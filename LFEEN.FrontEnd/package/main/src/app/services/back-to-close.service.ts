import { EnvironmentProviders, Injectable, Injector, NgZone, OnDestroy, inject, provideEnvironmentInitializer } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';

// Client BUG-4041 (same code): the browser runs a window's popstate listeners in the order they were added. The router's
// (Location's) is added as the app starts; one the service added later, on the first sheet opened,
// ran after it, and its stopImmediatePropagation kept nothing out: the router heard every Back of
// ours, and one heard while a navigation was on its way cancelled it (BUG-4040). Added here, before
// provideRouter, and without building the service (which would build the router and its listener
// first), it runs first and can keep the router out.
let listeningFromStart = false;
export function provideBackToClose(): EnvironmentProviders {
  return provideEnvironmentInitializer(() => {
    if (typeof window === 'undefined') return;
    const injector = inject(Injector);
    listeningFromStart = true;
    window.addEventListener('popstate', (event) => injector.get(BackToCloseService).heard(event), true);
  });
}

// The mark a sheet's step carries in history.state, beside the router's own keys.
const STEP_KEY = 'lfeenSheetStep';

// How long our own Back (history.back()) is waited for before what waits on it goes ahead anyway.
const OWN_BACK_WAIT_MS = 1000;

interface OpenStep {
  id: number;
  close: () => void;
  // history.length right after its step was pushed (HOST): unchanged at close, no address was pushed since.
  length?: number;
}

interface OwnBack {
  // The step it takes off: landing on it again means something was pushed after it in between.
  from: number;
  waiting: Array<() => void>;
  timer: ReturnType<typeof setTimeout>;
  // HOST: the address the page put on the step (replaceUrl), given to the entry Back lands on.
  carry?: { state: unknown; url: string } | null;
}

/**
 * Admin BUG-4567: HOST's service as it is (plus forget, below), for the booking details and eSIM drawers:
 * Back with one open left the whole list (bookings, eSIM) for the page before it, losing the filters
 * and the page. Only the pages that call opened() are touched; with no step open every Back goes to
 * the router as before.
 *
 * HOST BUG-4059, as in the client (BUG-3988): Back (the phone's or the browser's) closes the sheet, drawer or viewer that is open, as it
 * does in an app, and the customer stays on the page with what they picked in it. It left the page
 * instead, the search sheet's place and dates or the filters ticked lost with it, and out of the site
 * when the page had been opened from a link.
 *
 * Each one, as it opens, adds a step to the history at the same address (opened); Back takes that
 * step off and the sheet is told to close. Closed by the page itself (its ✕, a pick, the dimmed page,
 * a swipe, Esc), its step is taken off too (closed), so the next Back leaves the page as before. A
 * close that goes on to another address (a search, filters applied, dates picked into the link) goes
 * there once the step is off (closed's then): pushed before, Back would land on the sheet's step
 * with nothing to close, or the step's Back would take the new address off.
 *
 * The router must not hear these Backs: a Back it hears while a navigation is on its way cancels that
 * navigation (BUG-4040). The app's listener, added before the router's (provideBackToClose), keeps them
 * from it. Without that listener the router hears them (BUG-4041), and the order is what holds: a
 * navigation goes after our Back (closed's then, afterNextClose), whose own work is put after the
 * router's (the setTimeout in onPopState), and no Back is sent while a navigation is on its way.
 */
@Injectable({ providedIn: 'root' })
export class BackToCloseService implements OnDestroy {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly zone = inject(NgZone);

  private readonly steps: OpenStep[] = [];
  private lastId = 0;
  private listening = false;
  private ownBack: OwnBack | null = null;
  // What waits for the next sheet to close on its own (afterNextClose).
  private nextClose: Array<() => void> = [];

  /**
   * Whether Back closes sheets here: on only in the app itself (provideBackToClose in app.config). The shared
   * sheets, popups and menus ask before adding a step, so the pages' own specs, built without app.config,
   * add none to the test's history (BUG-4059).
   */
  isOn(): boolean {
    return listeningFromStart;
  }

  /** A sheet opened: its step is added, and close is called when Back takes it off. */
  opened(close: () => void): number {
    if (typeof window === 'undefined') return 0;
    this.listen();
    // Above the ids of an earlier visit (a reload keeps the steps in the history), so a Back to one of
    // those is below every sheet open now.
    const id = (this.lastId = Math.max(Date.now(), this.lastId + 1));
    const step: OpenStep = { id, close };
    this.steps.push(step);
    // Behind our own Back still on its way: pushed now, that Back would take this step off instead.
    this.afterOwnBack(() => {
      if (!this.steps.some((s) => s.id === id)) return;
      history.pushState({ ...this.currentState(), [STEP_KEY]: id }, '');
      step.length = history.length;
    });
    return id;
  }

  /**
   * The page closed the sheet itself: its step is taken off (when the browser is on it). then, a
   * navigation that goes with the close, runs once it is off, or at once when there is none.
   */
  closed(id: number, then?: () => void): void {
    const at = this.steps.findIndex((s) => s.id === id);
    const step = at >= 0 ? this.steps[at] : null;
    if (at >= 0) this.steps.splice(at, 1);
    const waiting = this.nextClose.splice(0);
    const after = waiting.length ? () => { then?.(); waiting.forEach((run) => run()); } : then;
    this.afterOwnBack(() => {
      const state = typeof window !== 'undefined' ? this.currentState() : {};
      const onItsStep = at >= 0 && typeof window !== 'undefined' && state[STEP_KEY] === id;
      // HOST (BUG-4059): the page wrote a new address over the step while the sheet was open (bookings
      // «تطبيق» puts the filters in the link with replaceUrl): the step is still the entry the browser is
      // on, under another address and without its mark. Its Back lands on the entry under it, which is given
      // that address, so the next Back leaves the page as before (it went back to the list without filters).
      const replaced = !onItsStep && !!step?.length && typeof window !== 'undefined'
        && !state[STEP_KEY] && history.length === step.length;
      // BUG-4041: where the router can hear our Back (no listener from the start), a navigation already on
      // its way is not raced: a Back heard mid-navigation cancelled it (BUG-4040: signed in from «تأكيد
      // الشراء», the customer stayed on the plan). The step is left under the address that navigation
      // pushes; one Back more, later, is the price. Listening from the start, the router does not hear it.
      if ((onItsStep || replaced) && (listeningFromStart || !this.router.getCurrentNavigation())) {
        this.goBack(id, after, replaced ? { state: { ...state }, url: location.href } : null);
      } else {
        after?.();
      }
    });
  }

  /**
   * A navigation that goes with a sheet about to close on its own, from outside it: the sign-in tells
   * its success, and the navbar goes on to where the sign-in was asked from, just before the sheet
   * closes itself. Started at once, it was cancelled by the sheet's own Back, and the customer stayed
   * on the page they signed in from (BUG-4040: «تأكيد الشراء» on an eSIM plan stayed on the plan). It
   * runs as closed's then does: once the next sheet to close has its step off; at once when none is
   * open; and in any case after OWN_BACK_WAIT_MS, should no sheet close.
   */
  afterNextClose(run: () => void): void {
    if (typeof window === 'undefined' || !this.steps.length) {
      this.afterOwnBack(run);
      return;
    }
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      this.nextClose = this.nextClose.filter((f) => f !== once);
      run();
    };
    const timer = setTimeout(() => this.zone.run(once), OWN_BACK_WAIT_MS);
    this.nextClose.push(once);
  }

  /**
   * Admin BUG-4567: the page behind the sheet is going away (a navigation elsewhere) with the sheet still
   * open. Its step is only dropped here, the history left as it is: a Back sent while the router is
   * leaving would fight that navigation, and close must not be called on a page that is gone. The step
   * left in the history costs one Back more, later (as closed's while a navigation is on its way).
   */
  forget(id: number): void {
    const at = this.steps.findIndex((s) => s.id === id);
    if (at >= 0) this.steps.splice(at, 1);
  }

  ngOnDestroy(): void {
    if (typeof window !== 'undefined') window.removeEventListener('popstate', this.onPopState, true);
    if (this.ownBack) clearTimeout(this.ownBack.timer);
    this.ownBack = null;
    this.steps.length = 0;
    this.nextClose = [];
  }

  // The app listens from its start (provideBackToClose); without it (a test, a page built without
  // app.config) the service listens from its first sheet, after the router, which then hears our Backs.
  private listen(): void {
    if (this.listening || listeningFromStart) return;
    this.listening = true;
    window.addEventListener('popstate', this.onPopState, true);
  }

  /** A popstate, from the listener added as the app starts. */
  heard(event: PopStateEvent): void {
    this.onPopState(event);
  }

  private readonly onPopState = (event: PopStateEvent): void => {
    const landed = Number((event.state as Record<string, unknown> | null)?.[STEP_KEY]) || 0;
    const own = this.ownBack;
    if (own) {
      event.stopImmediatePropagation();
      if (landed === own.from) {
        // Something was pushed after the step before our Back ran, and the Back took that off: the
        // address goes forward to it again, the step left under it.
        history.forward();
        return;
      }
      // After the router's own handling, had it heard it (a browser that runs listeners in the order
      // they were added): a navigation waiting on this Back must come after.
      setTimeout(() => this.zone.run(() => this.ownBackArrived()));
      return;
    }
    if (!this.steps.length) return;

    // The customer's Back. On the page the router shows, the router has nothing to do (it would skip
    // the same address); elsewhere it is a real move between addresses, and it goes on as usual.
    if (this.onRoutersPage()) event.stopImmediatePropagation();
    // Every sheet opened after the step Back landed on closes, the last opened first. Taken off the list
    // before any close runs (admin BUG-4567): a close that adds a step again (a sheet kept open) put it
    // back into this same list, the loop took it off and closed it again, and the tab hung for good.
    const closing: OpenStep[] = [];
    while (this.steps.length && this.steps[this.steps.length - 1].id > landed) {
      closing.push(this.steps.pop()!);
    }
    this.zone.run(() => closing.forEach((step) => step.close()));
  };

  private goBack(from: number, then?: () => void, carry: OwnBack['carry'] = null): void {
    this.ownBack = {
      from,
      waiting: then ? [then] : [],
      timer: setTimeout(() => this.zone.run(() => this.ownBackArrived()), OWN_BACK_WAIT_MS),
      carry,
    };
    history.back();
  }

  private ownBackArrived(): void {
    const own = this.ownBack;
    if (!own) return;
    clearTimeout(own.timer);
    this.ownBack = null;
    // The address the page had put on the step (HOST): the router never heard this Back, and still is there.
    if (own.carry) history.replaceState(own.carry.state, '', own.carry.url);
    const waiting = own.waiting;
    while (waiting.length) {
      waiting.shift()!();
      // One of them went back again (another sheet's step under it): the rest wait for that.
      if (this.ownBack) {
        (this.ownBack as OwnBack).waiting.push(...waiting);
        return;
      }
    }
  }

  private afterOwnBack(run: () => void): void {
    if (this.ownBack) this.ownBack.waiting.push(run);
    else run();
  }

  private currentState(): Record<string, unknown> {
    const state = history.state;
    return state && typeof state === 'object' ? state : {};
  }

  private onRoutersPage(): boolean {
    try {
      return this.router.serializeUrl(this.router.parseUrl(this.location.path(true))) === this.router.url;
    } catch {
      return false;
    }
  }
}
