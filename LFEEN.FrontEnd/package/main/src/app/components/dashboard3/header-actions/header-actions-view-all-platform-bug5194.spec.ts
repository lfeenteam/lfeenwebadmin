import { TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';

import { HeaderActionsComponent } from './header-actions.component';
import { ThemeToggleComponent } from '../theme-toggle/theme-toggle.component';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { AdminNotificationsStore } from 'src/app/pages/dashboards/dashboard3/services/admin-notifications-store.service';
import { NotificationNavigator } from 'src/app/pages/dashboards/dashboard3/services/notification-navigator.service';
import { AdminNotification } from 'src/app/pages/dashboards/dashboard3/interfaces/admin-notification.model';
import { RIDE_ROUTES } from 'src/app/pages/dashboards/dashboard3/apps/ride/ride.routes';

@Component({ selector: 'app-d3-theme-toggle', standalone: true, template: '' })
class ThemeToggleStub {}

/** BUG-5194: "view all notifications" opens the inbox of the platform shown, not always Lfeen's. */
describe('HeaderActionsComponent: view all notifications keeps the platform (BUG-5194)', () => {
  let component: HeaderActionsComponent;
  let router: Router;
  let navigate: jasmine.Spy;
  let navigatorOpens: boolean;

  const store = {
    items: signal<AdminNotification[]>([]),
    unreadCount: signal(0),
    markingAll: signal(false),
    loading: signal(false),
    listError: signal(false),
    forbidden: signal(false),
    refresh: jasmine.createSpy('refresh'),
    markAllAsRead: jasmine.createSpy('markAllAsRead'),
  };

  beforeEach(() => {
    navigatorOpens = true;
    TestBed.configureTestingModule({
      imports: [HeaderActionsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AdminNotificationsStore, useValue: store },
        { provide: NotificationNavigator, useValue: { openingId: signal(null), open: () => navigatorOpens } },
        { provide: LoginService, useValue: { currentUser: signal({ fullName: 'QA Admin', roles: ['SuperAdmin'] }) } },
        { provide: ToastrService, useValue: { error: jasmine.createSpy('error') } },
      ],
    });
    TestBed.overrideComponent(HeaderActionsComponent, {
      remove: { imports: [ThemeToggleComponent] },
      add: { imports: [ThemeToggleStub] },
    });
    router = TestBed.inject(Router);
    navigate = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    component = TestBed.createComponent(HeaderActionsComponent).componentInstance;
  });

  const at = (url: string) => spyOnProperty(router, 'url', 'get').and.returnValue(url);

  it('from a Ride page it opens /d3/ride/notifications', () => {
    at('/ar/d3/ride/dashboard');
    component.navigateTo('notifications');
    expect(navigate).toHaveBeenCalledWith('/ar/d3/ride/notifications');
  });

  it('keeps the language of the URL on Ride', () => {
    at('/en/d3/ride/trips?status=active');
    component.navigateTo('notifications');
    expect(navigate).toHaveBeenCalledWith('/en/d3/ride/notifications');
  });

  it('from Ride\'s own inbox it stays there', () => {
    at('/ar/d3/ride/notifications?tab=reviews');
    component.navigateTo('notifications');
    expect(navigate).toHaveBeenCalledWith('/ar/d3/ride/notifications');
  });

  it('from a Lfeen page it still opens /d3/notifications (unchanged)', () => {
    at('/ar/d3/bookings');
    component.navigateTo('notifications');
    expect(navigate).toHaveBeenCalledWith('/ar/d3/notifications');
  });

  it('a Lfeen page whose name starts with "ride" is not Ride', () => {
    at('/ar/d3/rides-report');
    component.navigateTo('notifications');
    expect(navigate).toHaveBeenCalledWith('/ar/d3/notifications');
  });

  it('the profile stays the shared /d3/profile, on Ride too', () => {
    at('/ar/d3/ride/dashboard');
    component.navigateTo('profile');
    expect(navigate).toHaveBeenCalledWith('/ar/d3/profile');
  });

  it('a Ride notification with no screen of its own falls back to Ride\'s inbox', () => {
    at('/ar/d3/ride/dashboard');
    navigatorOpens = false;
    component.openNotification({
      id: '1', type: 'UnknownType', title: 't', body: '', isRead: false, readAt: null,
      createdAt: new Date().toISOString(), referenceId: null, referenceType: null,
    });
    expect(navigate).toHaveBeenCalledWith('/ar/d3/ride/notifications');
  });
});

describe('RIDE_ROUTES: notifications inbox (BUG-5194)', () => {
  const route = RIDE_ROUTES.find(r => r.path === 'notifications');

  it('registers /d3/ride/notifications with the notifications page flag', () => {
    expect(route).toBeDefined();
    expect(route!.loadComponent).toBeDefined();
    expect(route!.canActivate?.length).toBe(1);
  });

  it('shows Ride in the breadcrumb, the inbox title and a back button', () => {
    expect(route!.data).toEqual(jasmine.objectContaining({
      header: 'page',
      titleKey: 'd3.notifications.pageTitle',
      breadcrumbKey: 'd3.ride.appName',
      showBack: true,
    }));
  });

  it('loads the same page as Lfeen\'s inbox', async () => {
    const { NotificationsComponent } = await import('src/app/pages/dashboards/dashboard3/pages-d3/notifications/notifications.component');
    expect(await (route!.loadComponent as () => Promise<unknown>)()).toBe(NotificationsComponent);
  });
});
