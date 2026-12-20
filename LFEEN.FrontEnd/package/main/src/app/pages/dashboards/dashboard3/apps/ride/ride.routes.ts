import { Routes } from '@angular/router';
import { RIDE_PAGES } from './ride-nav';

/**
 * Lfeen Ride's pages, mounted under /:lang/d3/ride by app.routes.ts (one loadChildren
 * entry), so this file grows instead of app.routes.ts. The parent route already runs
 * authGuard and the `ride` page flag.
 *
 * Page permissions: add a pageAccessGuard per page once the backend publishes the Ride
 * permission names.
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
  ...RIDE_PAGES.filter((page) => page.slug !== 'dashboard').map((page) => ({
    path: page.slug,
    loadComponent: () =>
      import('./pages/coming-soon/ride-coming-soon.component').then((m) => m.RideComingSoonComponent),
    data: pageHeader(`d3.ride.nav.pages.${page.slug}`),
  })),
];
