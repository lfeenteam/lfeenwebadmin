import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, CanActivateFn, Route, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { LoginService } from '../../services/login/login.service';
import { RIDE_PAGE_PERMISSIONS, RIDE_ROUTES } from './ride.routes';
import { rideTripTime } from './pages/trips/ride-trips-format';
import { RIDE_ADMIN_SCREENS_LOCAL_DATA } from './services/ride-admin-screens.service';

/** Every Ride path (parents joined to their children) with the guards on the way to it. */
function flatten(routes: Route[], prefix = '', guards: CanActivateFn[] = []): { path: string; guards: CanActivateFn[] }[] {
  return routes.flatMap((r) => {
    const path = [prefix, r.path ?? ''].filter(Boolean).join('/');
    const all = [...guards, ...((r.canActivate ?? []) as CanActivateFn[])];
    return r.children ? flatten(r.children, path, all) : r.redirectTo ? [] : [{ path, guards: all }];
  });
}

const ALL_RIDE = Object.values(RIDE_PAGE_PERMISSIONS);

/** The permission each page must ask for (TAS-3892): the one its API answers 403 without. */
const EXPECTED: Record<string, string> = {
  zones: 'RideZones.View',
  // TAS-3726: city-features and launch-flags sit in the zones relay, with its permission.
  'launch-features': 'RideZones.View',
  approvals: 'RideDrivers.View',
  'approvals/:driverId': 'RideDrivers.View',
  captains: 'RideDrivers.View',
  'captains/:driverId': 'RideDrivers.View',
  'captain-terms': 'RideDrivers.View',
  'captain-terms/new': 'RideDrivers.View',
  'captain-terms/:version': 'RideDrivers.View',
  'captain-terms/:version/acceptances': 'RideDrivers.View',
  'operations-map': 'RideDrivers.View',
  // TAS-4211: the relay reads the demand map with RideTrips.View.
  'demand-map': 'RideTrips.View',
  trips: 'RideTrips.View',
  'trips/reports': 'RideTrips.View',
  'trips/:tripId': 'RideTrips.View',
  // TAS-3815: the relay reads the rider terms with RideTrips.View.
  'rider-terms': 'RideTrips.View',
  'rider-terms/new': 'RideTrips.View',
  'rider-terms/:version': 'RideTrips.View',
  'rider-terms/:version/acceptances': 'RideTrips.View',
  pricing: 'RidePricing.View',
  'pricing/commission': 'RidePricing.View',
  'pricing/trip-fees': 'RidePricing.View',
  sos: 'RideSafety.View',
  'sos/:incidentId': 'RideSafety.View',
  support: 'RideSupport.View',
  'support/disputes/:disputeId': 'RideSupport.View',
  // TAS-4090: one refund request, under the support page's guard.
  'support/refunds/:refundId': 'RideSupport.View',
  'support/:caseId': 'RideSupport.View',
  finance: 'RideFinance.View',
  'financial-reports': 'RideFinance.View',
  money: 'RideFinance.View',
  'money/captains/:driverId': 'RideFinance.View',
  // TAS-3725: the electronic payments and their daily reconciliation (relay api/admin/ride/payments…).
  payments: 'RideFinance.View',
  'payments/:paymentId': 'RideFinance.View',
  reconciliation: 'RideFinance.View',
  // TAS-3728: A-012 and A-019 read the relay now (document-expiry, pricing-rules/simulate).
  'document-expiry': 'RideDrivers.View',
  'pricing/simulation': 'RidePricing.View',
};

/**
 * TAS-3674: the new screens still on local sample data, so their guard lets every Ride admin in
 * (rideViewGuard's localData). Once wired to the relay they move to EXPECTED with these.
 */
const LOCAL_DATA_PAGES: Record<string, string> = {
  dispatch: 'RideTrips.View',
  'payment-settings': 'RideFinance.View',
};

describe('Ride page permission guards (TAS-3892)', () => {
  const permissions = signal<string[]>([]);
  const pages = flatten(RIDE_ROUTES);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: LoginService, useValue: { permissions } }],
    });
  });

  /** true = opens; otherwise the URL it is sent to. */
  function open(path: string, perms: string[], lang = 'en'): true | string {
    permissions.set(perms);
    const page = pages.find((p) => p.path === path);
    if (!page) throw new Error(`no route ${path}`);
    const state = { url: `/${lang}/d3/ride/${path}` } as RouterStateSnapshot;
    for (const guard of page.guards) {
      const result = TestBed.runInInjectionContext(() => guard({} as ActivatedRouteSnapshot, state));
      if (result instanceof UrlTree) return TestBed.inject(Router).serializeUrl(result);
      if (result !== true) return String(result);
    }
    return true;
  }

  it('guards every built page with its own view permission', () => {
    for (const [path, permission] of Object.entries(EXPECTED)) {
      expect(open(path, [permission])).withContext(`${path} with ${permission}`).toBeTrue();
      const others = ALL_RIDE.filter((p) => p !== permission);
      expect(open(path, others)).withContext(`${path} without ${permission}`).toBe('/en/d3/no-access');
    }
  });

  it('TAS-3674: the new screens on local sample data open for every Ride admin until they read the relay', () => {
    expect(RIDE_ADMIN_SCREENS_LOCAL_DATA).toBeTrue();
    for (const path of Object.keys(LOCAL_DATA_PAGES)) {
      const page = pages.find((p) => p.path === path);
      expect(page?.guards.length).withContext(path).toBe(1);
      expect(open(path, [])).withContext(path).toBeTrue();
    }
  });

  it('a full admin (every Ride permission) still opens every page', () => {
    for (const path of Object.keys(EXPECTED)) {
      expect(open(path, [...ALL_RIDE, 'RideTrips.Manage', 'RidePricing.Manage'])).withContext(path).toBeTrue();
    }
  });

  it('sends a refused Arabic admin to the Arabic "no permission" page', () => {
    expect(open('pricing', ['RideTrips.View'], 'ar')).toBe('/ar/d3/no-access');
  });

  it('matches the permission name case-insensitively, like the rest of the panel', () => {
    expect(open('trips', ['ridetrips.view'])).toBeTrue();
  });

  it('a Manage permission alone does not open the page (the list needs View)', () => {
    expect(open('pricing', ['RidePricing.Manage'])).toBe('/en/d3/no-access');
  });

  it('leaves the dashboard, the tickets and the "coming soon" pages unguarded', () => {
    // BUG-5194: the notifications inbox reads api/notifications (no Ride permission); only its page flag guards it.
    const flagOnly = new Set(['notifications']);
    for (const p of pages.filter((x) => !(x.path in EXPECTED) && !(x.path in LOCAL_DATA_PAGES))) {
      expect(p.guards.length).withContext(p.path).toBe(flagOnly.has(p.path) ? 1 : 0);
      expect(open(p.path, [])).withContext(p.path).toBeTrue();
    }
    expect(pages.some((p) => p.path === 'dashboard')).toBeTrue();
    expect(pages.some((p) => p.path === 'tickets/:id')).toBeTrue();
  });
});

describe('rideTripTime clock (TAS-3892)', () => {
  const translate = (lang: string) => ({ currentLang: lang, instant: (k: string) => k }) as unknown as TranslateService;

  it('English shows a 12-hour time, so 01:01 no longer reads as 1 PM', () => {
    // 22:01 UTC = 01:01 Riyadh the next day; 10:44 UTC = 13:44 Riyadh.
    const night = rideTripTime(translate('en'), '2026-12-13T22:01:00Z', '2026-12-24');
    const noon = rideTripTime(translate('en'), '2026-12-13T10:44:00Z', '2026-12-24');
    expect(night.time).toMatch(/^1:01\s?am$/i);
    expect(noon.time).toMatch(/^1:44\s?pm$/i);
    expect(night.day).toBe('14 Dec');
    expect(night.full).toMatch(/1:01\s?am/i);
  });

  it('Arabic keeps its 12-hour time with ص / م', () => {
    const night = rideTripTime(translate('ar'), '2026-12-13T22:01:00Z', '2026-12-24');
    const noon = rideTripTime(translate('ar'), '2026-12-13T10:44:00Z', '2026-12-24');
    expect(night.time).toContain('1:01');
    expect(night.time).toContain('ص');
    expect(noon.time).toContain('1:44');
    expect(noon.time).toContain('م');
  });
});
