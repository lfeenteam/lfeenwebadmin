import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Event as RouterEvent, NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { ShellMainFocusService } from './shell-main-focus.service';

describe('ShellMainFocusService (BUG-4215)', () => {
  let events: Subject<RouterEvent>;
  let service: ShellMainFocusService;
  let sidebarLink: HTMLAnchorElement;
  let main: HTMLElement;
  let opener: HTMLButtonElement;
  let id = 1; // id 1 = the app's first navigation (already done when the shell attaches)

  function navigate(url: string): void {
    id++;
    events.next(new NavigationEnd(id, url, url));
  }

  /** «عرض الشكوى»: focused, then removed with the old page — focus falls to <body>. */
  function openFromContent(url: string): void {
    opener.focus();
    expect(document.activeElement).toBe(opener);
    opener.remove();
    navigate(url);
  }

  beforeEach(() => {
    events = new Subject<RouterEvent>();
    TestBed.configureTestingModule({
      providers: [
        ShellMainFocusService,
        { provide: Router, useValue: { events, url: '/ar/d3/complaints?tab=hosts' } },
      ],
    });
    service = TestBed.inject(ShellMainFocusService);

    sidebarLink = document.createElement('a');
    sidebarLink.href = '#';
    main = document.createElement('main');
    main.id = 'd3-main-content';
    opener = document.createElement('button');
    main.appendChild(opener);
    document.body.append(sidebarLink, main);
    service.attach(main);
  });

  afterEach(() => {
    service.ngOnDestroy();
    sidebarLink.remove();
    main.remove();
  });

  it('opening a details page from a button in the content puts focus on <main>, not <body>', fakeAsync(() => {
    openFromContent('/ar/d3/complaints/16df70ff?tab=hosts&mode=view');
    tick();
    expect(document.activeElement).toBe(main);
    expect(main.getAttribute('tabindex')).toBe('-1');
  }));

  it('the next Tab starts inside the content: tabindex is removed when <main> loses focus', fakeAsync(() => {
    openFromContent('/ar/d3/clients/42');
    tick();
    const field = document.createElement('input');
    main.appendChild(field);
    field.focus();
    expect(main.hasAttribute('tabindex')).toBeFalse();
    expect(main.hasAttribute('data-route-focus')).toBeFalse();
  }));

  it('leaves focus on a sidebar link the admin navigated from', fakeAsync(() => {
    sidebarLink.focus();
    navigate('/ar/d3/clients');
    tick();
    expect(document.activeElement).toBe(sidebarLink);
    expect(main.hasAttribute('tabindex')).toBeFalse();
  }));

  it('leaves focus on a field the new page focused itself', fakeAsync(() => {
    opener.remove();
    navigate('/ar/d3/clients');
    const search = document.createElement('input');
    main.appendChild(search);
    search.focus();
    tick();
    expect(document.activeElement).toBe(search);
  }));

  it('does nothing on a query-only change (tab, filters, ?mode=)', fakeAsync(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    navigate('/ar/d3/complaints?tab=customers');
    tick();
    expect(document.activeElement).not.toBe(main);
    expect(main.hasAttribute('tabindex')).toBeFalse();
  }));

  it("does nothing on the app's first navigation", fakeAsync(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    events.next(new NavigationEnd(1, '/ar/d3/clients', '/ar/d3/clients'));
    tick();
    expect(document.activeElement).not.toBe(main);
  }));

  it('does not scroll: the scroll restoration owns the position', fakeAsync(() => {
    const spy = spyOn(main, 'focus').and.callThrough();
    openFromContent('/ar/d3/clients/42');
    tick();
    expect(spy).toHaveBeenCalledWith({ preventScroll: true });
  }));

  it('leaves <main> untouched when it cannot take focus (inert behind the mobile drawer)', fakeAsync(() => {
    opener.remove();
    main.setAttribute('inert', '');
    navigate('/ar/d3/clients/42');
    tick();
    expect(document.activeElement).not.toBe(main);
    expect(main.hasAttribute('tabindex')).toBeFalse();
    main.removeAttribute('inert');
  }));

  it('stops after the shell is destroyed', fakeAsync(() => {
    service.ngOnDestroy();
    openFromContent('/ar/d3/clients/42');
    tick();
    expect(document.activeElement).not.toBe(main);
  }));

  describe('skip link target — focusMain()', () => {
    it('moves focus to <main>', () => {
      sidebarLink.focus();
      expect(service.focusMain()).toBeTrue();
      expect(document.activeElement).toBe(main);
    });

    it('returns false when there is no <main> to go to', () => {
      main.remove();
      expect(service.focusMain()).toBeFalse();
    });
  });
});
