import { Routes } from '@angular/router';
import { RIDE_PAGE_SLUGS } from './ride-nav';
import {
  RIDE_ZONES_LOCAL_DATA, RideZonesApi, RideZonesHttpService, RideZonesLocalService,
} from './services/ride-zones.service';
import {
  RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversHttpService, RideDriversLocalService,
} from './services/ride-drivers.service';

/** Pages that have their own component; every other slug opens "coming soon". */
const BUILT_PAGES = new Set(['dashboard', 'zones', 'captains', 'approvals']);

/**
 * Lfeen Ride's pages, mounted under /:lang/d3/ride by app.routes.ts (one loadChildren
 * entry), so this file grows instead of app.routes.ts. The parent route already runs
 * authGuard and the `ride` page flag.
 *
 * The parent route also checks the admin has Lfeen Ride (ridePlatformGuard). The API answers
 * 403 to a page whose permission the admin lacks (e.g. the dashboard needs RideTrips.View).
 */
const pageHeader = (titleKey: string, live = false) => ({
  header: 'page',
  titleKey,
  breadcrumbKey: 'd3.ride.appName',
  showLive: live,
  showDate: live,
});

export const RIDE_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'dashboard',
  },
  {
    path: 'dashboard',
    loadComponent: () =>
      import('./pages/dashboard/ride-dashboard.component').then((m) => m.RideDashboardComponent),
    data: pageHeader('d3.ride.nav.pages.dashboard', true),
  },
  {
    // TAS-3541: service zones and vehicle categories (sidebar key ride-zones). Local sample data
    // while RIDE_ZONES_LOCAL_DATA is on; the admin API relay otherwise.
    path: 'zones',
    loadComponent: () =>
      import('./pages/zones/ride-zones.component').then((m) => m.RideZonesComponent),
    providers: [{ provide: RideZonesApi, useClass: RIDE_ZONES_LOCAL_DATA ? RideZonesLocalService : RideZonesHttpService }],
    data: pageHeader('d3.ride.nav.pages.zones'),
  },
  {
    // TAS-3518: captain review. The payload's one entry (ride-drivers) shows as two sidebar
    // items: approvals and captains (sidebar.service splitRideDrivers). Each has its list and
    // its review page, so the sidebar keeps the right item lit. This empty-path parent only
    // shares one RideDriversApi between them (local data stays in step); any other path falls
    // through to the routes below.
    path: '',
    providers: [{ provide: RideDriversApi, useClass: RIDE_DRIVERS_LOCAL_DATA ? RideDriversLocalService : RideDriversHttpService }],
    children: (['approvals', 'captains'] as const).map((view) => ({
      path: view,
      children: [
        {
          path: '',
          loadComponent: () =>
            import('./pages/drivers/ride-drivers.component').then((m) => m.RideDriversComponent),
          data: { ...pageHeader(`d3.ride.nav.pages.${view}`), driversView: view },
        },
        {
          path: ':driverId',
          loadComponent: () =>
            import('./pages/drivers/review/ride-driver-review.component').then((m) => m.RideDriverReviewComponent),
          data: { ...pageHeader('d3.ride.drivers.review.pageTitle'), showBack: true },
        },
      ],
    })),
  },
  // Every other sidebar page opens a "coming soon" page until it is built.
  ...RIDE_PAGE_SLUGS.filter((slug) => !BUILT_PAGES.has(slug)).map((slug) => ({
    path: slug,
    loadComponent: () =>
      import('./pages/coming-soon/ride-coming-soon.component').then((m) => m.RideComingSoonComponent),
    data: pageHeader(`d3.ride.nav.pages.${slug}`),
  })),
];
