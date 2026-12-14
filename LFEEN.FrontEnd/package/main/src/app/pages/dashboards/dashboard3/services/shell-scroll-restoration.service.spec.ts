import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Event as RouterEvent, NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { ShellScrollRestorationService } from './shell-scroll-restoration.service';

describe('ShellScrollRestorationService (BUG-3973)', () => {
  let events: Subject<RouterEvent>;
  let service: ShellScrollRestorationService;
  let scroller: HTMLElement;
  let content: HTMLElement;
  let id = 0;

  function navigate(url: string, trigger: 'imperative' | 'popstate' | 'hashchange' = 'imperative'): void {
    id++;
    events.next(new NavigationStart(id, url, trigger));
    events.next(new NavigationEnd(id, url, url));
  }

  beforeEach(() => {
    events = new Subject<RouterEvent>();
    TestBed.configureTestingModule({
      providers: [
        ShellScrollRestorationService,
        { provide: Router, useValue: { events, url: '/en/d3/account-management' } },
      ],
    });
    service = TestBed.inject(ShellScrollRestorationService);

    scroller = document.createElement('main');
    scroller.style.cssText = 'height:200px;overflow-y:auto;';
    content = document.createElement('div');
    content.style.height = '3000px';
    scroller.appendChild(content);
    document.body.appendChild(scroller);
    service.attach(scroller);
  });

  afterEach(() => {
    service.ngOnDestroy();
    scroller.remove();
  });

  it('starts a new page at the top', () => {
    scroller.scrollTop = 900;
    navigate('/en/d3/roles');
    expect(scroller.scrollTop).toBe(0);
  });

  it('restores the list position on browser back', fakeAsync(() => {
    scroller.scrollTop = 900;
    navigate('/en/d3/roles');
    navigate('/en/d3/account-management', 'popstate');
    tick(1000);
    expect(scroller.scrollTop).toBe(900);
  }));

  it('also restores on hashchange (HashLocationStrategy back)', fakeAsync(() => {
    scroller.scrollTop = 700;
    navigate('/en/d3/roles');
    navigate('/en/d3/account-management', 'hashchange');
    tick(1000);
    expect(scroller.scrollTop).toBe(700);
  }));

  it('waits for the list data before restoring', fakeAsync(() => {
    scroller.scrollTop = 1500;
    navigate('/en/d3/roles');
    content.style.height = '0px'; // the list is fetched again: empty at first
    navigate('/en/d3/account-management', 'popstate');
    tick(200);
    expect(scroller.scrollTop).toBe(0);
    content.style.height = '3000px'; // data arrived
    tick(1000);
    expect(scroller.scrollTop).toBe(1500);
  }));

  it('stops restoring when the admin scrolls during loading', fakeAsync(() => {
    scroller.scrollTop = 1500;
    navigate('/en/d3/roles');
    content.style.height = '0px';
    navigate('/en/d3/account-management', 'popstate');
    tick(100);
    scroller.dispatchEvent(new Event('wheel'));
    content.style.height = '3000px';
    tick(1000);
    expect(scroller.scrollTop).toBe(0);
  }));

  it('keeps one position per URL (query included)', fakeAsync(() => {
    navigate('/en/d3/notifications?tab=unread');
    scroller.scrollTop = 400;
    navigate('/en/d3/roles');
    scroller.scrollTop = 1200;
    navigate('/en/d3/notifications?tab=unread', 'popstate');
    tick(1000);
    expect(scroller.scrollTop).toBe(400);
    navigate('/en/d3/roles', 'popstate');
    tick(1000);
    expect(scroller.scrollTop).toBe(1200);
  }));

  it('leaves scroll alone on a query-only change (tab switch)', () => {
    scroller.scrollTop = 600;
    navigate('/en/d3/account-management?tab=pending');
    expect(scroller.scrollTop).toBe(600);
  });

  it('goes to the top on back to a page it never saw', fakeAsync(() => {
    scroller.scrollTop = 600;
    navigate('/en/d3/clients', 'popstate');
    tick(1000);
    expect(scroller.scrollTop).toBe(0);
  }));

  it('scrollToTop() goes to the top without moving focus (BUG-4049)', () => {
    const btn = document.createElement('button');
    content.appendChild(btn);
    btn.focus();
    scroller.scrollTop = 1500;
    service.scrollToTop();
    expect(scroller.scrollTop).toBe(0);
    expect(document.activeElement).toBe(btn);
  });

  it('scrollToTop() cancels a pending back restore (BUG-4049)', fakeAsync(() => {
    scroller.scrollTop = 1500;
    navigate('/en/d3/roles');
    content.style.height = '0px';
    navigate('/en/d3/account-management', 'popstate');
    tick(100);
    service.scrollToTop();
    content.style.height = '3000px';
    tick(1000);
    expect(scroller.scrollTop).toBe(0);
  }));

  it('cancels a pending restore when another navigation starts', fakeAsync(() => {
    scroller.scrollTop = 1500;
    navigate('/en/d3/roles');
    content.style.height = '0px';
    navigate('/en/d3/account-management', 'popstate');
    tick(100);
    navigate('/en/d3/clients');
    content.style.height = '3000px';
    tick(1000);
    expect(scroller.scrollTop).toBe(0);
  }));
});
