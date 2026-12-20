import { Routes } from '@angular/router';

/**
 * The driver app's pages, mounted under /:lang/d3/drivers by app.routes.ts (one
 * loadChildren entry), so this file grows instead of app.routes.ts. The parent route
 * already runs authGuard and the `drivers` page flag.
 *
 * Page permissions: add a pageAccessGuard per page once the backend publishes the
 * driver permission names.
 */
export const DRIVERS_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'overview',
  },
  {
    path: 'overview',
    loadComponent: () =>
      import('./pages/overview/drivers-overview.component').then(
        (m) => m.DriversOverviewComponent
      ),
    data: {
      header: 'page',
      titleKey: 'd3.drivers.overview.title',
      breadcrumbKey: 'd3.drivers.appName',
      showLive: false,
      showDate: false,
    },
  },
];
