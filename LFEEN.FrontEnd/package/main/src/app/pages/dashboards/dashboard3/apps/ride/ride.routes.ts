import { Routes } from '@angular/router';
import { RIDE_PAGE_SLUGS } from './ride-nav';
import {
  RIDE_ZONES_LOCAL_DATA, RideZonesApi, RideZonesHttpService, RideZonesLocalService,
} from './services/ride-zones.service';
import {
  RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversHttpService, RideDriversLocalService,
} from './services/ride-drivers.service';
import { RIDE_TRIPS_LOCAL_DATA, RideTripsApi, RideTripsHttpService, RideTripsLocalService } from './services/ride-trips.service';
import { RIDE_PRICING_LOCAL_DATA, RidePricingApi, RidePricingHttpService, RidePricingLocalService } from './services/ride-pricing.service';
import { RIDE_SAFETY_LOCAL_DATA, RideSafetyApi, RideSafetyHttpService, RideSafetyLocalService } from './services/ride-safety.service';

/** Pages that have their own component; every other slug opens "coming soon". */
const BUILT_PAGES = new Set(['dashboard', 'zones', 'captains', 'approvals', 'trips', 'pricing', 'sos']);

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
  {
    // TAS-3596: trips (sidebar key ride-trips): the list and one trip's page share one RideTripsApi.
    path: 'trips',
    providers: [{ provide: RideTripsApi, useClass: RIDE_TRIPS_LOCAL_DATA ? RideTripsLocalService : RideTripsHttpService }],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/trips/ride-trips.component').then((m) => m.RideTripsComponent),
        data: pageHeader('d3.ride.nav.pages.trips', true),
      },
      {
        path: ':tripId',
        loadComponent: () => import('./pages/trips/detail/ride-trip-detail.component').then((m) => m.RideTripDetailComponent),
        data: { ...pageHeader('d3.ride.trips.detail.pageTitle'), showBack: true },
      },
    ],
  },
  {
    // TAS-3596: trip prices (sidebar key ride-pricing): versions per zone and category.
    path: 'pricing',
    loadComponent: () => import('./pages/pricing/ride-pricing.component').then((m) => m.RidePricingComponent),
    providers: [{ provide: RidePricingApi, useClass: RIDE_PRICING_LOCAL_DATA ? RidePricingLocalService : RidePricingHttpService }],
    data: pageHeader('d3.ride.nav.pages.pricing'),
  },
  {
    // TAS-3659: SOS reports (sidebar key ride-safety). The list and one report's page share one
    // RideSafetyApi; the report's page also ends a trip for emergency through RideTripsApi.
    path: 'sos',
    providers: [
      { provide: RideSafetyApi, useClass: RIDE_SAFETY_LOCAL_DATA ? RideSafetyLocalService : RideSafetyHttpService },
      { provide: RideTripsApi, useClass: RIDE_TRIPS_LOCAL_DATA ? RideTripsLocalService : RideTripsHttpService },
    ],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/safety/ride-safety.component').then((m) => m.RideSafetyComponent),
        data: pageHeader('d3.ride.nav.pages.sos', true),
      },
      {
        path: ':incidentId',
        loadComponent: () => import('./pages/safety/detail/ride-safety-detail.component').then((m) => m.RideSafetyDetailComponent),
        data: { ...pageHeader('d3.ride.safety.detail.pageTitle'), showBack: true },
      },
    ],
  },
  // The guide's address for a report (…/ride/safety/{id}) opens the same page.
  { path: 'safety', pathMatch: 'full', redirectTo: 'sos' },
  { path: 'safety/:incidentId', redirectTo: 'sos/:incidentId' },
  // Every other sidebar page opens a "coming soon" page until it is built.
  ...RIDE_PAGE_SLUGS.filter((slug) => !BUILT_PAGES.has(slug)).map((slug) => ({
    path: slug,
    loadComponent: () =>
      import('./pages/coming-soon/ride-coming-soon.component').then((m) => m.RideComingSoonComponent),
    data: pageHeader(`d3.ride.nav.pages.${slug}`),
  })),
];
