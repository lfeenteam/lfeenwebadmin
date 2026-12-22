import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Event as RouterEvent, NavigationEnd, NavigationSkipped, NavigationStart, Router, provideRouter } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { BackToCloseService } from './back-to-close.service';

@Component({ standalone: true, template: '' })
class AnyPage {}

const STEP_KEY = 'lfeenSheetStep';
const stepNow = (): unknown => (history.state as Record<string, unknown> | null)?.[STEP_KEY];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + 2000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await pause(10);
  }
};

// HOST BUG-4059: the client's service and its spec, as they are (client BUG-3988, BUG-4040, BUG-4041).
// BUG-3988: Back with a sheet open left the page. The service gives each sheet a step in the browser's
// own history at the same address, which Back takes off. These run on the test browser's real history,
// each Back awaited before the next test. The router not hearing those Backs in the app rests on the
// listener provideBackToClose adds before the router's (BUG-4041), checked in the browser: it is not
// provided here, as its listener outlives a TestBed.
describe('BackToCloseService', () => {
  let service: BackToCloseService;
  let heard: RouterEvent[];

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([
      // A navigation that never ends: one on its way when a sheet closes.
      { path: 'slow-bug-4041', component: AnyPage, canActivate: [() => new Promise<boolean>(() => undefined)] },
      { path: '**', component: AnyPage },
    ])] });
    const router = TestBed.inject(Router);
    // The router on the page the test runs on, listening to Back as the app's does.
    const ready = firstValueFrom(router.events.pipe(filter((e) => e instanceof NavigationEnd)));
    router.initialNavigation();
    await ready;
    heard = [];
    router.events.subscribe((e) => {
      if (e instanceof NavigationStart || e instanceof NavigationSkipped) heard.push(e);
    });
    service = TestBed.inject(BackToCloseService);
  });

  afterEach(async () => {
    // Nothing of a test's own left on its way into the next.
    await until(() => !(service as unknown as { ownBack: unknown }).ownBack, 'our own Back');
    await pause(30);
  });

  it('adds a step at the same address, which Back takes off, closing the sheet', async () => {
    const address = location.href;
    const close = jasmine.createSpy('close');
    const id = service.opened(close);
    expect(stepNow()).toBe(id);
    expect(location.href).toBe(address);

    history.back();
    await until(() => close.calls.count() === 1, 'the sheet to close');
    await pause(30);

    expect(stepNow()).toBeUndefined();
    expect(location.href).toBe(address);
    expect(heard).toEqual([]);
  });

  it('takes the step off when the page closes the sheet, and goes on after it', async () => {
    const close = jasmine.createSpy('close');
    const then = jasmine.createSpy('then');
    const id = service.opened(close);

    service.closed(id, then);
    expect(then).not.toHaveBeenCalled();
    await until(() => then.calls.count() === 1, 'what goes on after the close');

    expect(stepNow()).toBeUndefined();
    expect(close).not.toHaveBeenCalled();
    expect(heard).toEqual([]);
  });

  // BUG-4041: without the listener from the start the router hears our Back, and one heard while a
  // navigation was on its way cancelled it (BUG-4040). Its step is left to that navigation instead.
  it('leaves its step, and goes on at once, while a navigation is on its way', async () => {
    const id = service.opened(() => undefined);
    void TestBed.inject(Router).navigateByUrl('/slow-bug-4041');
    await pause(10);
    expect(TestBed.inject(Router).getCurrentNavigation()).not.toBeNull();
    const then = jasmine.createSpy('then');

    service.closed(id, then);

    expect(then).toHaveBeenCalled();
    expect(stepNow()).toBe(id);
    expect((service as unknown as { ownBack: unknown }).ownBack).toBeNull();
    // The step left is the navigation's to cover; unmarked, so the next test starts on no step.
    const { [STEP_KEY]: _left, ...rest } = (history.state ?? {}) as Record<string, unknown>;
    history.replaceState(rest, '');
  });

  // HOST BUG-4059: bookings «تطبيق» writes the filters in the link with replaceUrl while the sheet closes: the
  // new address lands on the sheet's step. Left there, Back from the filtered list went to the list without filters.
  it('a step the page wrote a new address over is taken off, and the entry under it gets that address', async () => {
    // The entry under the step, marked to know it again; the router's replaceUrl as it writes the real history
    // (in a TestBed its own goes to a stand-in one).
    const page = location.pathname;
    history.replaceState({ ...(history.state ?? {}), under: 'page' }, '');
    const landed: unknown[] = [];
    const onPop = (e: PopStateEvent) => landed.push((e.state as Record<string, unknown> | null)?.['under']);
    window.addEventListener('popstate', onPop);
    const id = service.opened(() => undefined);
    history.replaceState({ navigationId: 99 }, '', page + '?status=1');
    const length = history.length;
    const then = jasmine.createSpy('then');

    service.closed(id, then);
    await until(() => then.calls.count() === 1, 'what goes on after the close');
    window.removeEventListener('popstate', onPop);

    expect(landed).toEqual(['page']);
    expect(location.pathname + location.search).toBe(page + '?status=1');
    expect(history.state).toEqual({ navigationId: 99 });
    expect(history.length).toBe(length);
    expect(heard).toEqual([]);
    history.replaceState({}, '', page);
  });

  // Admin BUG-4567: the page behind the drawer left with it open — its close is never called afterwards.
  it('forgets a step without going back, and never closes it on a later Back', async () => {
    const close = jasmine.createSpy('close');
    const id = service.opened(close);
    const length = history.length;

    service.forget(id);
    expect(history.length).toBe(length);
    expect(stepNow()).toBe(id);

    history.back();
    await pause(80);
    expect(close).not.toHaveBeenCalled();
  });

  // Admin BUG-4567: the eSIM drawer kept open under a dialog added its step again from its close, and the
  // loop over the steps closed that new one too, again and again: the tab hung.
  it('a sheet that adds its step again as Back closes it is closed once, and stays with its new step', async () => {
    let closes = 0;
    let again = 0;
    const keepOpen = () => {
      closes++;
      again = service.opened(() => undefined);
    };
    service.opened(keepOpen);

    history.back();
    await until(() => closes > 0, 'the sheet to be told');
    await pause(50);

    expect(closes).toBe(1);
    expect(again).toBeGreaterThan(0);
    expect(stepNow()).toBe(again);

    // Its new step off again, so the next test starts on no step.
    service.closed(again);
    await until(() => stepNow() === undefined, 'the new step to come off');
  });

  it('goes on at once when the sheet has no step of its own', () => {
    const then = jasmine.createSpy('then');
    service.closed(0, then);
    expect(then).toHaveBeenCalled();
  });

  it('closes the sheet on top only, the one under it on the next Back', async () => {
    const under = jasmine.createSpy('under');
    const top = jasmine.createSpy('top');
    service.opened(under);
    service.opened(top);

    history.back();
    await until(() => top.calls.count() === 1, 'the top sheet to close');
    expect(under).not.toHaveBeenCalled();

    history.back();
    await until(() => under.calls.count() === 1, 'the sheet under it to close');
    expect(stepNow()).toBeUndefined();
  });

  it('adds the step of a sheet opened while the last one\'s Back is on its way after that Back', async () => {
    const first = service.opened(() => undefined);
    const close = jasmine.createSpy('close');
    service.closed(first);
    const second = service.opened(close);

    await until(() => stepNow() === second, 'the second sheet\'s step');

    history.back();
    await until(() => close.calls.count() === 1, 'the second sheet to close');
    expect(stepNow()).toBeUndefined();
  });

  // HOST: a step written over in place (a navigation with replaceUrl) is still the entry the browser is on: it is
  // taken off, the entry under it taking its address (see the BUG-4059 test above); the client forgets it.
  it('takes off a step a navigation in place wrote over, and goes on after', async () => {
    const id = service.opened(() => undefined);
    history.replaceState({}, '');
    const then = jasmine.createSpy('then');

    service.closed(id, then);
    await until(() => then.calls.count() === 1, 'what goes on after the close');

    expect(stepNow()).toBeUndefined();
    expect(heard).toEqual([]);
  });

  // BUG-4040: the sign-in told its success (the navbar going on to the checkout) just before it closed
  // itself, and the sheet's own Back cancelled that navigation.
  describe('a navigation that waits for the next sheet to close', () => {
    it('goes on once that sheet\'s step is off, not before', async () => {
      const id = service.opened(() => undefined);
      let stepWhenRun: unknown = 'not run';
      const run = jasmine.createSpy('run').and.callFake(() => (stepWhenRun = stepNow()));

      service.afterNextClose(run);
      expect(run).not.toHaveBeenCalled();

      service.closed(id);
      expect(run).not.toHaveBeenCalled();
      await until(() => run.calls.count() === 1, 'what waited for the close');
      expect(stepWhenRun).toBeUndefined();
      expect(heard).toEqual([]);
    });

    it('goes on at once when no sheet is open', () => {
      const run = jasmine.createSpy('run');
      service.afterNextClose(run);
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('goes on anyway after a while when no sheet closes', async () => {
      const id = service.opened(() => undefined);
      const run = jasmine.createSpy('run');
      service.afterNextClose(run);

      await pause(1100);
      expect(run).toHaveBeenCalledTimes(1);

      // Closed later, it is not run a second time.
      service.closed(id);
      await until(() => stepNow() === undefined, 'the step to come off');
      expect(run).toHaveBeenCalledTimes(1);
    });
  });
});
