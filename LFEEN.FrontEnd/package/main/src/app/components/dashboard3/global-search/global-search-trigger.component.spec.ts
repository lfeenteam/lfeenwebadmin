import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconSearch, IconX } from 'angular-tabler-icons/icons';
import { of } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { SidebarService } from 'src/app/pages/dashboards/dashboard3/services/sidebar.service';
import { AdminSearchService } from 'src/app/pages/dashboards/dashboard3/services/admin-search.service';
import { GlobalSearchTriggerComponent } from './global-search-trigger.component';

describe('GlobalSearchTriggerComponent (TAS-2999)', () => {
  let fixture: ComponentFixture<GlobalSearchTriggerComponent>;
  let component: GlobalSearchTriggerComponent;
  const lastQuery = signal('');

  beforeEach(() => {
    lastQuery.set('');
    TestBed.configureTestingModule({
      imports: [GlobalSearchTriggerComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconSearch, IconX })],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AdminSearchService, useValue: { search: () => of({}), lastQuery, recent: signal([]), remember: () => {}, clearRecent: () => {} } },
        { provide: ToastrService, useValue: { error: () => {} } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: LoginService, useValue: { permissions: signal([]), sidebar: signal([]), isLoggedIn: signal(true) } },
        { provide: SidebarService, useValue: { sidebarItems: signal([]) } },
      ],
    });
    fixture = TestBed.createComponent(GlobalSearchTriggerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => document.querySelectorAll('.d3-gs-list-pane').forEach(p => p.remove()));

  const key = (k: string) => component.onKeydown(new KeyboardEvent('keydown', { key: k }));

  it('opens the list under the field as soon as the admin types, sharing the text with it', fakeAsync(() => {
    component.onInput('احمد');
    expect(component.isOpen()).toBeTrue();
    expect(lastQuery()).toBe('احمد');
    expect(document.querySelector('.d3-gs-list-pane app-d3-global-search-panel')).not.toBeNull();
    tick(500);
  }));

  it('Esc closes the list, then clears the text', fakeAsync(() => {
    component.onInput('احمد');
    key('Escape');
    expect(component.isOpen()).toBeFalse();
    expect(lastQuery()).toBe('احمد');
    key('Escape');
    expect(lastQuery()).toBe('');
    tick(500);
  }));

  it('ArrowDown reopens a closed list; Tab closes it', fakeAsync(() => {
    key('ArrowDown');
    expect(component.isOpen()).toBeTrue();
    key('Tab');
    expect(component.isOpen()).toBeFalse();
    tick(500);
  }));

  describe('with a modal dialog open (BUG-4412)', () => {
    const field = () => fixture.nativeElement.querySelector('.gs-box-input') as HTMLInputElement;
    const openDialogs = (ids: string[]) =>
      spyOnProperty(TestBed.inject(MatDialog), 'openDialogs', 'get').and.returnValue(ids.map(id => ({ id })) as never);
    const ctrlK = () => {
      const event = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true });
      document.dispatchEvent(event);
      return event;
    };

    it('Ctrl+K does nothing: focus stays put, no list, and the browser shortcut is still taken', fakeAsync(() => {
      openDialogs(['faq-dialog']);
      const event = ctrlK();
      expect(event.defaultPrevented).toBeTrue();
      expect(document.activeElement).not.toBe(field());
      expect(component.isOpen()).toBeFalse();
      tick(500);
    }));

    it('the list never opens over it', fakeAsync(() => {
      openDialogs(['faq-dialog']);
      component.openList();
      expect(component.isOpen()).toBeFalse();
      tick(500);
    }));

    it("the search's own full-screen sheet doesn't count as a blocking dialog", fakeAsync(() => {
      openDialogs(['d3-global-search']);
      component.openList();
      expect(component.isOpen()).toBeTrue();
      tick(500);
    }));
  });

  it('Esc in the field never reaches a dialog or drawer listening on the document (BUG-4412)', fakeAsync(() => {
    const input = fixture.nativeElement.querySelector('.gs-box-input') as HTMLInputElement;
    const outside = jasmine.createSpy('document Esc');
    document.addEventListener('keydown', outside);
    try {
      const esc = () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      component.onInput('علاء');
      esc(); // closes the list
      expect(component.isOpen()).toBeFalse();
      esc(); // clears the text
      expect(lastQuery()).toBe('');
      esc(); // leaves the field
      expect(outside).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', outside);
    }
    tick(500);
  }));
});
