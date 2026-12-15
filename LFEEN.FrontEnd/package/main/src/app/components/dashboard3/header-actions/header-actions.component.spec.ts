import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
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

@Component({ selector: 'app-d3-theme-toggle', standalone: true, template: '' })
class ThemeToggleStub {}

const notification = (id: string): AdminNotification => ({
  id, type: 'SystemAlert', title: `n-${id}`, body: '', isRead: false, readAt: null,
  createdAt: new Date().toISOString(), referenceId: null, referenceType: null,
});

/** BUG-4019: where keyboard focus goes after "mark all as read" in the header's notifications menu. */
describe('HeaderActionsComponent: mark all as read focus (BUG-4019)', () => {
  let fixture: ComponentFixture<HeaderActionsComponent>;
  let resolveRequest: (ok: boolean) => void;
  const toastError = jasmine.createSpy('error');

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
    store.items.set([notification('1'), notification('2'), notification('3')]);
    store.unreadCount.set(3);
    store.markingAll.set(false);
    toastError.calls.reset();
    // Same contract as the real store: busy flag while sending, read state only on success.
    store.markAllAsRead.and.callFake(() => {
      if (store.markingAll()) return Promise.resolve(false);
      store.markingAll.set(true);
      return new Promise<boolean>(resolve => {
        resolveRequest = ok => {
          if (ok) {
            store.items.update(list => list.map(n => ({ ...n, isRead: true })));
            store.unreadCount.set(0);
          }
          store.markingAll.set(false);
          resolve(ok);
        };
      });
    });

    TestBed.configureTestingModule({
      imports: [HeaderActionsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AdminNotificationsStore, useValue: store },
        { provide: NotificationNavigator, useValue: { openingId: signal(null), open: () => true } },
        { provide: LoginService, useValue: { currentUser: signal({ fullName: 'QA Admin', roles: ['SuperAdmin'] }) } },
        { provide: ToastrService, useValue: { error: toastError } },
      ],
    });
    TestBed.overrideComponent(HeaderActionsComponent, {
      remove: { imports: [ThemeToggleComponent] },
      add: { imports: [ThemeToggleStub] },
    });
    fixture = TestBed.createComponent(HeaderActionsComponent);
    fixture.detectChanges();
  });

  afterEach(() => (document.activeElement as HTMLElement | null)?.blur());

  /** The menu renders in the CDK overlay, outside the component. */
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
  const items = () => Array.from(document.querySelectorAll<HTMLElement>('.d3-notif-item'));
  const markAllButton = () => $<HTMLButtonElement>('.d3-notif-link');
  const settle = () => new Promise(r => setTimeout(r));
  /** MatMenu reads the legacy keyCode, which a synthetic KeyboardEvent leaves at 0. */
  const KEY_CODES: Record<string, number> = { ArrowDown: 40, Escape: 27 };
  const key = (k: string) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    Object.defineProperty(e, 'keyCode', { get: () => KEY_CODES[k] });
    document.activeElement!.dispatchEvent(e);
  };

  async function openMenuAndPressMarkAll(): Promise<HTMLButtonElement> {
    (fixture.nativeElement.querySelector('.d3-notification-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    await settle();
    const button = markAllButton()!;
    button.focus();
    // Enter on a focused button: a click with detail 0.
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    fixture.detectChanges();
    // Chromium drops focus from the disabled button to <body>; make that deterministic here.
    expect(button.disabled).toBeTrue();
    button.blur();
    return button;
  }

  it('success: the button disappears and focus moves to the first notification, not <body>', async () => {
    await openMenuAndPressMarkAll();
    resolveRequest(true);
    await settle();

    expect(markAllButton()).toBeNull();
    expect(items().some(i => i.classList.contains('is-unread'))).toBeFalse();
    expect(document.activeElement).toBe(items()[0]);
    expect($('.d3-notif-panel')).not.toBeNull(); // menu stays open
  });

  it('success: ArrowDown continues from the focused notification (the menu key manager follows)', async () => {
    await openMenuAndPressMarkAll();
    resolveRequest(true);
    await settle();

    key('ArrowDown');
    fixture.detectChanges();
    expect(document.activeElement).toBe(items()[1]);
  });

  it('failure (500): the error toast shows and focus goes back to the re-enabled button', async () => {
    const button = await openMenuAndPressMarkAll();
    resolveRequest(false);
    await settle();

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(markAllButton()).toBe(button);
    expect(button.disabled).toBeFalse();
    expect(document.activeElement).toBe(button);
    expect(items().every(i => i.classList.contains('is-unread'))).toBeTrue();
  });

  it('focus the user moved during the request (ArrowDown to an item) is left alone', async () => {
    await openMenuAndPressMarkAll();
    items()[2].focus();
    resolveRequest(true);
    await settle();

    expect(document.activeElement).toBe(items()[2]);
  });

  it('a menu closed with Escape during the request keeps focus on the bell', async () => {
    await openMenuAndPressMarkAll();
    items()[0].focus();
    key('Escape');
    fixture.detectChanges();
    await settle();
    const bell = fixture.nativeElement.querySelector('.d3-notification-btn') as HTMLElement;
    expect(document.activeElement).toBe(bell);

    resolveRequest(true);
    await settle();
    expect(document.activeElement).toBe(bell);
  });

  it('an empty list after success falls back to "view all notifications"', async () => {
    await openMenuAndPressMarkAll();
    store.items.set([]);
    resolveRequest(true);
    await settle();

    expect(document.activeElement).toBe($('.d3-notif-footer'));
  });
});
