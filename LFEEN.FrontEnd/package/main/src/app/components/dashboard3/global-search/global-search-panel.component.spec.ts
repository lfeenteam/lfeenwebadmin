import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router } from '@angular/router';
import { LocationStrategy } from '@angular/common';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconSearch, IconX } from 'angular-tabler-icons/icons';
import { Subject, of } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { SidebarService } from 'src/app/pages/dashboards/dashboard3/services/sidebar.service';
import { AdminSearchService } from 'src/app/pages/dashboards/dashboard3/services/admin-search.service';
import { AdminSearchResult } from 'src/app/pages/dashboards/dashboard3/interfaces/admin-search.model';
import { GlobalSearchPanelComponent, SEARCH_DEBOUNCE_MS } from './global-search-panel.component';

describe('GlobalSearchPanelComponent (TAS-2999)', () => {
  let fixture: ComponentFixture<GlobalSearchPanelComponent>;
  let component: GlobalSearchPanelComponent;
  let search: jasmine.Spy;
  let navigate: jasmine.Spy;
  let navigateByUrl: jasmine.Spy;
  let close: jasmine.Spy;
  const permissions = signal<string[]>([]);
  const recent = signal<string[]>([]);

  const result: AdminSearchResult = {
    clients: { total: 7, items: [{ title: 'أحمد علي', subtitle: '050•••4567', ids: { userId: 'u1' } }] },
    bookings: { total: 1, items: [{ title: 'BK-100', ids: { bookingId: 'b1', bookingNumber: 'BK-100' } }] },
    // No id → can't be opened → left out.
    accounts: { total: 1, items: [{ title: 'No id', ids: {} }] },
    settlements: null,
  };

  beforeEach(() => {
    permissions.set(['Clients.View', 'Bookings.View', 'Accounts.View']);
    recent.set([]);
    search = jasmine.createSpy('search').and.returnValue(of(result));
    navigate = jasmine.createSpy('navigate').and.resolveTo(true);
    navigateByUrl = jasmine.createSpy('navigateByUrl').and.resolveTo(true);
    close = jasmine.createSpy('close');

    TestBed.configureTestingModule({
      imports: [GlobalSearchPanelComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconSearch, IconX })],
      providers: [
        { provide: AdminSearchService, useValue: { search, lastQuery: signal(''), recent, remember: (q: string) => recent.set([q]), clearRecent: () => recent.set([]) } },
        { provide: Router, useValue: { navigate, navigateByUrl, createUrlTree: () => ({}), serializeUrl: () => '/x' } },
        { provide: LocationStrategy, useValue: { prepareExternalUrl: (u: string) => '#' + u } },
        { provide: ToastrService, useValue: { error: () => {} } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: LoginService, useValue: { permissions, sidebar: signal([]) } },
        {
          provide: SidebarService,
          useValue: {
            sidebarItems: signal([
              { title: 'الحجوزات', link: '/d3/bookings', icon: 'calendar-time' },
              { title: 'الاشتراكات', link: null, children: [{ title: 'أكواد الخصم', link: '/d3/subscriptions/discount-codes' }] },
            ]),
          },
        },
      ],
    });
  });

  // Created inside each fakeAsync test: RxJS reuses the debounce's timer, so one started
  // outside the fake clock would never fire on tick().
  function create(): void {
    fixture = TestBed.createComponent(GlobalSearchPanelComponent);
    component = fixture.componentInstance;
    component.closeRequest.subscribe(close);
    fixture.detectChanges();
    tick(); // the panel focuses its field after the first render
  }

  function type(text: string): void {
    component.onInput(text);
    TestBed.flushEffects(); // toObservable() emits through an effect
    fixture.detectChanges();
  }

  it('waits for a typing pause and sends one request for the last query', fakeAsync(() => {
    create();
    type('اح');
    tick(100);
    type('احم');
    tick(100);
    type('احمد');
    expect(search).not.toHaveBeenCalled();
    tick(SEARCH_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.calls.mostRecent().args[0]).toBe('احمد');
    discardPeriodicTasks();
  }));

  it('drops the response of a query the admin kept typing past', fakeAsync(() => {
    create();
    const first = new Subject<AdminSearchResult>();
    search.and.returnValues(first, of(result));
    type('ah');
    tick(SEARCH_DEBOUNCE_MS);
    type('ahmed');
    tick(SEARCH_DEBOUNCE_MS);
    expect(first.observed).toBeFalse(); // switchMap unsubscribed → the HTTP request is cancelled
    expect(component.state().q).toBe('ahmed');
  }));

  it('does not call the server below two characters, sends Arabic digits as Latin', fakeAsync(() => {
    create();
    type('٠');
    tick(SEARCH_DEBOUNCE_MS);
    expect(search).not.toHaveBeenCalled();
    type('٠٥٠');
    tick(SEARCH_DEBOUNCE_MS);
    expect(search.calls.mostRecent().args[0]).toBe('050');
  }));

  it('groups results by type, leaving out unopenable and forbidden ones', fakeAsync(() => {
    create();
    type('احمد');
    tick(SEARCH_DEBOUNCE_MS);
    expect(component.groups().map(g => g.key)).toEqual(['clients', 'bookings']);

    permissions.set(['Bookings.View']); // no Clients.* → the clients group disappears
    expect(component.groups().map(g => g.key)).toEqual(['bookings']);
  }));

  it('offers "view all" when the server has more than it sent', fakeAsync(() => {
    create();
    type('احمد');
    tick(SEARCH_DEBOUNCE_MS);
    const clients = component.groups().find(g => g.key === 'clients')!;
    expect(clients.total).toBe(7);
    expect(clients.more).toEqual(jasmine.objectContaining({ kind: 'scope', type: 'clients' }));
    expect(component.groups().find(g => g.key === 'bookings')!.more).toBeNull();
  }));

  it('matches dashboard pages locally, ignoring hamza and case', fakeAsync(() => {
    create();
    type('اكواد');
    expect(component.groups()[0].key).toBe('pages');
    expect(component.groups()[0].rows[0].title).toBe('أكواد الخصم');
    tick(SEARCH_DEBOUNCE_MS);
  }));

  it('puts an exact match first, so one Enter opens it', fakeAsync(() => {
    create();
    type('BK-100');
    tick(SEARCH_DEBOUNCE_MS);
    fixture.detectChanges();
    expect(component.groups()[0].key).toBe('best');
    // ...and it isn't repeated in its own group.
    expect(component.groups().find(g => g.key === 'bookings')).toBeUndefined();
    component.onKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(close).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/', 'ar', 'd3', 'bookings'], { queryParams: { booking: 'b1' } });
    tick(1);
  }));

  it('opens a page from the sidebar by its link', fakeAsync(() => {
    create();
    type('الحجوزات');
    component.onKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(navigateByUrl).toHaveBeenCalledWith('/ar/d3/bookings');
    tick(SEARCH_DEBOUNCE_MS);
  }));

  it('marks the matched part of a title, loosely like the search', fakeAsync(() => {
    create();
    type('احمد');
    tick(SEARCH_DEBOUNCE_MS);
    const row = component.groups().find(g => g.key === 'clients')!.rows[0];
    expect(row.titleParts).toEqual([{ text: 'أحمد', hit: true }, { text: ' علي', hit: false }]);
  }));

  it('shows recent searches and quick pages before anything is typed, and remembers an opened search', fakeAsync(() => {
    create();
    expect(component.groups().map(g => g.key)).toEqual(['suggested']);
    type('BK-100');
    tick(SEARCH_DEBOUNCE_MS);
    component.run('gs-best');
    expect(recent()).toEqual(['BK-100']);
    tick(1);
  }));

  it('filters by type: Tab cycles the filters and a filter fetches a proper list of its type', fakeAsync(() => {
    create();
    type('احمد');
    tick(SEARCH_DEBOUNCE_MS);
    expect(component.scopes().map(s => s.scope)).toEqual(['all', 'clients', 'bookings']);
    search.calls.reset();
    const tab = new KeyboardEvent('keydown', { key: 'Tab' });
    expect(component.onKeydown(tab)).toBeTrue();
    expect(component.scope()).toBe('clients');
    // 7 clients, 1 sent → ask for more of that type only.
    expect(search).toHaveBeenCalledWith('احمد', 20, ['clients']);
    expect(component.groups().map(g => g.key)).toEqual(['clients']);
  }));

  it('lets letters and digits be typed in the sheet field, still taking over the arrows (BUG-3243)', fakeAsync(() => {
    create();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('.gs-input');
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
      input.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press('a')).toBeFalse();
    expect(press('5')).toBeFalse();
    expect(press('Backspace')).toBeFalse();
    expect(press('ArrowDown')).toBeTrue(); // the suggestions are listed → the arrow moves through them
  }));

  it('ends the list with "see all results", which opens the results page', fakeAsync(() => {
    create();
    type('احمد');
    tick(SEARCH_DEBOUNCE_MS);
    const options = component.options();
    expect(options[options.length - 1].id).toBe('gs-all-results');
    component.run('gs-all-results');
    expect(navigate).toHaveBeenCalledWith(['/', 'ar', 'd3', 'search'], { queryParams: { q: 'احمد' } });
    tick(1);
  }));

  it('lets letters and digits be typed in the full-screen field (BUG #2279)', fakeAsync(() => {
    create();
    const input = fixture.nativeElement.querySelector('input.gs-input') as HTMLInputElement;
    for (const key of ['a', 'Z', '5', 'ن']) {
      const e = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
      input.dispatchEvent(e);
      expect(e.defaultPrevented).withContext(key).toBeFalse();
    }
  }));

  it('sends nothing for a query of emoji / invisible marks, and says there are no results', fakeAsync(() => {
    create();
    type('😀‏');
    tick(SEARCH_DEBOUNCE_MS);
    fixture.detectChanges();
    expect(search).not.toHaveBeenCalled();
    expect(component.noResults()).toBeTrue();
  }));
});
