import { Routes } from '@angular/router';
import { RIDE_PAGE_SLUGS } from './ride-nav';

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
  // Every other sidebar page opens a "coming soon" page until it is built.
  ...RIDE_PAGE_SLUGS.filter((slug) => slug !== 'dashboard').map((slug) => ({
    path: slug,
    loadComponent: () =>
      import('./pages/coming-soon/ride-coming-soon.component').then((m) => m.RideComingSoonComponent),
    data: pageHeader(`d3.ride.nav.pages.${slug}`),
  })),
];
