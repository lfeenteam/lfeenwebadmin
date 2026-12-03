import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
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
});
