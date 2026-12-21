import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { SpyLocation, provideLocationMocks } from '@angular/common/testing';
import { Router, Routes, provideRouter, withRouterConfig } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { LoginService } from '../pages/dashboards/dashboard3/services/login/login.service';
import { HasUnsavedChanges, unsavedChangesGuard } from './unsaved-changes.guard';
import {
  canceledNavigationHistoryConfig,
  provideCanceledNavigationUrlSync,
} from './canceled-navigation-history';

/** What the "leave without saving?" dialog answers, and how often it was shown. */
const confirm = { asked: 0, leave: false };

@Component({ standalone: true, template: 'page' })
class PlainPage {}

@Component({ standalone: true, template: 'form' })
class DirtyForm implements HasUnsavedChanges {
  hasUnsavedChanges() {
    return true;
  }
  confirmDiscard() {
    confirm.asked++;
    return Promise.resolve(confirm.leave);
  }
}

const routes: Routes = [
  { path: 'settings', component: PlainPage },
  { path: 'roles', component: PlainPage },
  { path: 'roles/add', component: DirtyForm, canDeactivate: [unsavedChangesGuard] },
];

describe('Back refused by "leave without saving?" keeps history in place (BUG-4568)', () => {
  let harness: RouterTestingHarness;
  let location: SpyLocation;
  let router: Router;

  /** 'fixed' = the app's setup; 'computed-only' = without the URL sync; 'old' = before the fix. */
  async function setUp(mode: boolean | 'computed-only') {
    const fixed = mode === true;
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          routes,
          mode === false ? withRouterConfig({ canceledNavigationResolution: 'replace' }) : canceledNavigationHistoryConfig,
        ),
        ...(fixed ? [provideCanceledNavigationUrlSync()] : []),
        provideLocationMocks(),
        { provide: LoginService, useValue: { isLoggedIn: () => true } },
      ],
    });
    harness = await RouterTestingHarness.create('/settings');
    location = TestBed.inject(Location) as SpyLocation;
    router = TestBed.inject(Router);
    // The app's initial navigation does this; the harness navigates without it.
    router.setUpLocationChangeListener();
    await harness.navigateByUrl('/roles');
    await harness.navigateByUrl('/roles/add');
  }

  /** Back/forward reach the router through a timer, and history.go() adds another pop. */
  async function settle() {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r));
      await harness.fixture.whenStable();
    }
  }

  async function back(leave: boolean) {
    confirm.leave = leave;
    location.back();
    await settle();
  }

  beforeEach(() => {
    confirm.asked = 0;
    confirm.leave = false;
  });

  it('stay, then back + leave, goes to the roles list (the reported steps)', async () => {
    await setUp(true);

    await back(false); // «البقاء»
    expect(confirm.asked).toBe(1);
    expect(location.path()).toBe('/roles/add');
    expect(router.url).toBe('/roles/add');

    await back(true); // «مغادرة»
    expect(confirm.asked).toBe(2);
    expect(location.path()).toBe('/roles');
    expect(router.url).toBe('/roles');

    await back(true);
    expect(location.path()).toBe('/settings');
    expect(router.url).toBe('/settings');
  });

  it('asks once per back: returning to the form after "stay" does not ask again', async () => {
    await setUp(true);
    await back(false);
    await settle();
    expect(confirm.asked).toBe(1);
  });

  it('stay twice, then leave, still goes to the roles list', async () => {
    await setUp(true);
    await back(false);
    await back(false);
    expect(location.path()).toBe('/roles/add');
    await back(true);
    expect(router.url).toBe('/roles');
  });

  it('leave on the first back goes to the roles list (unchanged)', async () => {
    await setUp(true);
    await back(true);
    expect(location.path()).toBe('/roles');
    expect(router.url).toBe('/roles');
  });

  it('forward after leaving returns to the form page and asks nothing there', async () => {
    await setUp(true);
    await back(true);
    location.forward();
    await settle();
    expect(router.url).toBe('/roles/add');
  });

  it('an in-app link refused with "stay" keeps the form and its history (unchanged)', async () => {
    await setUp(true);
    confirm.leave = false;
    await router.navigateByUrl('/settings');
    await settle();
    expect(confirm.asked).toBe(1);
    expect(location.path()).toBe('/roles/add');

    await back(true);
    expect(router.url).toBe('/roles');
  });

  it('a hash typed in the address bar and refused puts the form URL back (unchanged)', async () => {
    await setUp(true);
    confirm.leave = false;
    location.simulateHashChange('/settings');
    await settle();
    expect(confirm.asked).toBe(1);
    expect(router.url).toBe('/roles/add');
    expect(location.path()).toBe('/roles/add');
  });

  it("'computed' alone would leave the typed hash in the address bar (why the URL sync exists)", async () => {
    await setUp('computed-only');
    location.simulateHashChange('/settings');
    await settle();
    expect(router.url).toBe('/roles/add');
    expect(location.path()).toBe('/settings');
  });

  it('without the fix the same steps skip the roles list (documents the bug)', async () => {
    await setUp(false);
    await back(false);
    expect(location.path()).toBe('/roles/add');
    await back(true);
    expect(router.url).toBe('/settings');
  });
});
