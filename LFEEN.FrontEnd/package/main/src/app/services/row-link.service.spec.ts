import { TestBed } from '@angular/core/testing';
import { HashLocationStrategy, LocationStrategy } from '@angular/common';
import { Router, provideRouter } from '@angular/router';
import { RowLinkService, isNewTabGesture } from './row-link.service';

describe('RowLinkService (BUG-4026)', () => {
  let service: RowLinkService;
  let router: Router;

  const click = (init: MouseEventInit = {}, type = 'click') => new MouseEvent(type, { bubbles: true, cancelable: true, ...init });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: LocationStrategy, useClass: HashLocationStrategy }],
    });
    service = TestBed.inject(RowLinkService);
    router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    spyOn(window, 'open');
  });

  it('builds a hash href that keeps the language', () => {
    const tree = router.createUrlTree(['/', 'ar', 'd3', 'platform-offers', 2]);
    expect(service.href(tree)).toBe('#/ar/d3/platform-offers/2');
  });

  it('a plain click navigates in place, as before', () => {
    const tree = router.createUrlTree(['/ar/d3/clients/5']);
    expect(service.open(tree, click())).toBe('same-tab');
    expect(router.navigateByUrl).toHaveBeenCalledWith(tree, undefined);
    expect(window.open).not.toHaveBeenCalled();
  });

  it('a keyboard Enter (no event / KeyboardEvent) navigates in place', () => {
    const tree = router.createUrlTree(['/ar/d3/clients/5']);
    expect(service.open(tree)).toBe('same-tab');
    expect(service.open(tree, new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }))).toBe('same-tab');
  });

  it('Ctrl/⌘+click and a middle click open a new tab and do not navigate', () => {
    const tree = router.createUrlTree(['/ar/d3/clients/5']);
    expect(service.open(tree, click({ ctrlKey: true }))).toBe('new-tab');
    expect(service.open(tree, click({ metaKey: true }))).toBe('new-tab');
    expect(service.open(tree, click({ button: 1 }, 'auxclick'))).toBe('new-tab');
    expect(window.open).toHaveBeenCalledWith('#/ar/d3/clients/5', '_blank', 'noopener');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('a right click (auxclick button 2) does nothing', () => {
    const tree = router.createUrlTree(['/ar/d3/clients/5']);
    expect(service.open(tree, click({ button: 2 }, 'auxclick'))).toBe('ignored');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('on the row link, a new-tab gesture is left to the browser (no second tab)', () => {
    const a = document.createElement('a');
    a.href = '#/ar/d3/clients/5';
    document.body.appendChild(a);
    const event = click({ ctrlKey: true });
    a.dispatchEvent(event);
    expect(service.open(router.createUrlTree(['/ar/d3/clients/5']), event)).toBe('new-tab');
    expect(window.open).not.toHaveBeenCalled();
    a.remove();
  });

  it('a plain click on the row link stops the raw href and navigates via the router', () => {
    const a = document.createElement('a');
    a.href = '#/ar/d3/clients/5';
    a.addEventListener('click', e => {
      expect(service.open(router.createUrlTree(['/ar/d3/clients/5']), e)).toBe('same-tab');
      expect(e.defaultPrevented).toBeTrue();
    });
    document.body.appendChild(a);
    a.dispatchEvent(click());
    expect(router.navigateByUrl).toHaveBeenCalled();
    a.remove();
  });

  it('isNewTabGesture: only Ctrl/⌘+left click and middle click', () => {
    expect(isNewTabGesture(click())).toBeFalse();
    expect(isNewTabGesture(click({ ctrlKey: true }))).toBeTrue();
    expect(isNewTabGesture(click({ metaKey: true }))).toBeTrue();
    expect(isNewTabGesture(click({ button: 1 }))).toBeTrue();
    expect(isNewTabGesture(click({ button: 2, ctrlKey: true }))).toBeFalse();
    expect(isNewTabGesture(undefined)).toBeFalse();
  });
});
