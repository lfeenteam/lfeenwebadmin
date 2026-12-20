import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CoreService } from 'src/app/services/core.service';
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
  const KEY_CODES: Record<string, number> = { ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35, Escape: 27, Tab: 9 };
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

  // ── BUG-4222: "mark all as read" reachable from the keyboard; unread state in the item's name ──
  async function openMenu(): Promise<void> {
    (fixture.nativeElement.querySelector('.d3-notification-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    await settle();
  }
  const press = async (k: string) => { key(k); fixture.detectChanges(); await settle(); };

  it('BUG-4222: "mark all as read" is a menu item; opening still focuses the first notification', async () => {
    await openMenu();
    expect(markAllButton()!.getAttribute('role')).toBe('menuitem');
    expect(document.activeElement).toBe(items()[0]);
  });

  it('BUG-4222: ArrowUp / Home reach "mark all", ArrowDown goes back to the notifications', async () => {
    await openMenu();
    await press('ArrowUp');
    expect(document.activeElement).toBe(markAllButton());
    await press('ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    await press('End');
    expect(document.activeElement).toBe($('.d3-notif-footer'));
    await press('Home');
    expect(document.activeElement).toBe(markAllButton());
  });

  it('BUG-4222: the arrow cycle wraps through "mark all" (mark all + notifications + footer)', async () => {
    await openMenu();
    const seen = new Set<Element | null>();
    for (let i = 0; i < 8; i++) { await press('ArrowDown'); seen.add(document.activeElement); }
    expect(seen.has(markAllButton())).toBeTrue();
    expect(seen.size).toBe(1 + items().length + 1);
  });

  it('BUG-4222: Enter on "mark all" reached with the arrows marks all and keeps the menu open', async () => {
    await openMenu();
    await press('ArrowUp');
    const button = markAllButton()!;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    fixture.detectChanges();
    expect(store.markAllAsRead).toHaveBeenCalled();
    resolveRequest(true);
    await settle();
    expect($('.d3-notif-panel')).not.toBeNull();
    expect(document.activeElement).toBe(items()[0]);
  });

  it('BUG-4222: failure returns focus to "mark all" and the key manager follows (ArrowDown → first notification)', async () => {
    await openMenuAndPressMarkAll();
    resolveRequest(false);
    await settle();
    expect(document.activeElement).toBe(markAllButton());
    await press('ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
  });

  it('BUG-4222: a disabled "mark all" (request running) is skipped by the arrows', async () => {
    await openMenu();
    store.markingAll.set(true);
    fixture.detectChanges();
    items()[0].focus();
    await press('ArrowUp');
    expect(document.activeElement).not.toBe(markAllButton());
    store.markingAll.set(false);
  });

  it('BUG-4222: unread items carry "unread" in their text; the dot is hidden from assistive tech', async () => {
    store.items.set([notification('1'), { ...notification('2'), isRead: true }]);
    store.unreadCount.set(1);
    fixture.detectChanges();
    await openMenu();
    const [unread, read] = items();
    // No translation loader here: the pipe returns the key.
    expect(unread.textContent!.trim().startsWith('d3.header.unread:')).toBeTrue();
    expect(read.textContent).not.toContain('d3.header.unread');
    const dot = unread.querySelector('.d3-notif-unread')!;
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    expect(dot.hasAttribute('aria-label')).toBeFalse();
  });
});

/** BUG-3696: the header's language switch must not change anything when the page refuses to be left. */
describe('HeaderActionsComponent: language switch (BUG-3696)', () => {
  let component: HeaderActionsComponent;
  let router: Router;
  let core: CoreService;
  let translate: TranslateService;
  let saved: Record<string, string | null>;

  const KEYS = ['preferred_language', 'app_settings'];

  beforeEach(() => {
    saved = {};
    KEYS.forEach(k => (saved[k] = localStorage.getItem(k)));
    localStorage.setItem('preferred_language', 'ar');

    TestBed.configureTestingModule({
      imports: [HeaderActionsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AdminNotificationsStore, useValue: { items: signal([]), unreadCount: signal(0), markingAll: signal(false), loading: signal(false), listError: signal(false), forbidden: signal(false), refresh: () => {}, markAllAsRead: () => Promise.resolve(true) } },
        { provide: NotificationNavigator, useValue: { openingId: signal(null), open: () => true } },
        { provide: LoginService, useValue: { currentUser: signal(null) } },
        { provide: ToastrService, useValue: { error: () => {} } },
      ],
    });
    TestBed.overrideComponent(HeaderActionsComponent, {
      remove: { imports: [ThemeToggleComponent] },
      add: { imports: [ThemeToggleStub] },
    });
    router = TestBed.inject(Router);
    core = TestBed.inject(CoreService);
    translate = TestBed.inject(TranslateService);
    core.setOptions({ language: 'ar', dir: 'rtl' });
    translate.use('ar');
    spyOnProperty(router, 'url', 'get').and.returnValue('/ar/d3/roles/add');
    component = TestBed.createComponent(HeaderActionsComponent).componentInstance;
  });

  afterEach(() => {
    KEYS.forEach(k => (saved[k] === null ? localStorage.removeItem(k) : localStorage.setItem(k, saved[k]!)));
  });

  const english = { language: 'English', code: 'en', icon: '' };
  const settle = () => new Promise(r => setTimeout(r));

  it('navigates first and changes nothing while the page is still asking', () => {
    const navigate = spyOn(router, 'navigateByUrl').and.returnValue(new Promise<boolean>(() => {}));
    component.changeLanguage(english);

    expect(navigate).toHaveBeenCalledWith('/en/d3/roles/add');
    expect(core.getLanguage()).toBe('ar');
    expect(translate.currentLang).toBe('ar');
    expect(localStorage.getItem('preferred_language')).toBe('ar');
  });

  it('"Cancel" (navigation refused) keeps Arabic and the saved preference', async () => {
    spyOn(router, 'navigateByUrl').and.resolveTo(false);
    component.changeLanguage(english);
    await settle();

    expect(core.getLanguage()).toBe('ar');
    expect(core.getOptions().dir).toBe('rtl');
    expect(translate.currentLang).toBe('ar');
    expect(localStorage.getItem('preferred_language')).toBe('ar');
  });

  it('a successful switch saves the new language as the preference', async () => {
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    component.changeLanguage(english);
    await settle();

    expect(core.getLanguage()).toBe('en');
    expect(core.getOptions().dir).toBe('ltr');
    expect(translate.currentLang).toBe('en');
    expect(localStorage.getItem('preferred_language')).toBe('en');
  });

  it('picking the current language again saves it without navigating', () => {
    const navigate = spyOn(router, 'navigateByUrl');
    localStorage.removeItem('preferred_language');
    component.changeLanguage({ language: 'العربية', code: 'ar', icon: '' });

    expect(navigate).not.toHaveBeenCalled();
    expect(localStorage.getItem('preferred_language')).toBe('ar');
  });
});
