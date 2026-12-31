import { CanActivateFn, Routes } from '@angular/router';
import { permissionGuard } from '../../../../../guards/page-access.guard';
import { pageFlagGuard } from '../../../../../guards/page-flag.guard';
import { hasPermission } from '../../../../../guards/page-access';
import { RIDE_PAGE_SLUGS } from './ride-nav';
import {
  RIDE_ZONES_LOCAL_DATA, RideZonesApi, RideZonesHttpService, RideZonesLocalService,
} from './services/ride-zones.service';
import {
  RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversHttpService, RideDriversLocalService,
} from './services/ride-drivers.service';
import { RIDE_TRIPS_LOCAL_DATA, RideTripsApi, RideTripsHttpService, RideTripsLocalService } from './services/ride-trips.service';
import { RideTripChatApi, RideTripChatHttpService } from './services/ride-trip-chat.service';
import { RIDE_PRICING_LOCAL_DATA, RidePricingApi, RidePricingHttpService, RidePricingLocalService } from './services/ride-pricing.service';
import {
  RIDE_COMMISSION_LOCAL_DATA, RideCommissionApi, RideCommissionHttpService, RideCommissionLocalService,
} from './services/ride-commission.service';
import { RIDE_SAFETY_LOCAL_DATA, RideSafetyApi, RideSafetyHttpService, RideSafetyLocalService } from './services/ride-safety.service';
import {
  RIDE_TRIP_ACCIDENTS_LOCAL_DATA, RideTripAccidentsApi, RideTripAccidentsHttpService, RideTripAccidentsLocalService,
} from './services/ride-trip-accidents.service';
import { RIDE_SUPPORT_LOCAL_DATA, RideSupportApi, RideSupportHttpService, RideSupportLocalService } from './services/ride-support.service';
import {
  RIDE_RATING_DISPUTES_LOCAL_DATA, RideRatingDisputesApi, RideRatingDisputesHttpService, RideRatingDisputesLocalService,
} from './services/ride-rating-disputes.service';
import {
  RIDE_LIVE_LOCAL_DATA, RideLiveDriversApi, RideLiveDriversHttpService, RideLiveDriversLocalService,
} from './services/ride-live-drivers.service';
import { RIDE_FINANCE_LOCAL_DATA, RideFinanceApi, RideFinanceHttpService, RideFinanceLocalService } from './services/ride-finance.service';
import { RideMoneyApi, RideMoneyHttpService } from './services/ride-money.service';
import { RidePaymentsApi, RidePaymentsHttpService } from './services/ride-payments.service';
import { RideTripMismatchApi, RideTripMismatchHttpService } from './services/ride-trip-mismatch.service';
import {
  RIDE_TRIP_REFUNDS_LOCAL_DATA, RideTripRefundsApi, RideTripRefundsHttpService, RideTripRefundsLocalService,
} from './services/ride-trip-refunds.service';
import { RideDriverTermsApi, RideDriverTermsHttpService } from './services/ride-driver-terms.service';
import { RideRiderTermsApi, RideRiderTermsHttpService } from './services/ride-rider-terms.service';
import { RidePaymentDeclarationsApi, RidePaymentDeclarationsHttpService } from './services/ride-payment-declarations.service';
import { RIDE_LAUNCH_LOCAL_DATA, RideLaunchApi, RideLaunchHttpService, RideLaunchLocalService } from './services/ride-launch.service';
import { RIDE_ADMIN_SCREENS_LOCAL_DATA, RideAdminScreensApi, RideAdminScreensLocalService } from './services/ride-admin-screens.service';
import { RideDocumentExpiryApi, RideDocumentExpiryHttpService } from './services/ride-document-expiry.service';
import { RideFareSimulationApi, RideFareSimulationHttpService } from './services/ride-fare-simulation.service';
import { RideDemandMapApi, RideDemandMapHttpService } from './services/ride-demand-map.service';

/** Pages that have their own component; every other slug opens "coming soon". */
const BUILT_PAGES = new Set([
  'dashboard', 'zones', 'captains', 'approvals', 'trips', 'pricing', 'sos', 'operations-map', 'support', 'lost-items', 'tickets',
  'finance', 'financial-reports', 'payments', 'reconciliation',
  // TAS-3674: A-015 (local sample data for now) and A-012 (the relay since TAS-3728).
  'dispatch', 'document-expiry',
  // TAS-4211: the demand map (the relay api/admin/ride/demand-map).
  'demand-map',
]);

// TAS-3674: A-015 dispatch and A-021 payment settings share one stand-in for their API (local sample data
// for now). A-012 and A-019 have their own HTTP services (TAS-3728).
const rideAdminScreensProvider = { provide: RideAdminScreensApi, useClass: RideAdminScreensLocalService };

const rideFinanceProvider = { provide: RideFinanceApi, useClass: RIDE_FINANCE_LOCAL_DATA ? RideFinanceLocalService : RideFinanceHttpService };
// The money box and the fee rules: the admin API relay only (api/admin/ride/…, TAS-3709).
const rideMoneyProvider = { provide: RideMoneyApi, useClass: RideMoneyHttpService };

/**
 * Lfeen Ride's pages, mounted under /:lang/d3/ride by app.routes.ts (one loadChildren
 * entry), so this file grows instead of app.routes.ts. The parent route already runs
 * authGuard and the `ride` page flag.
 *
 * The parent route also checks the admin has Lfeen Ride (ridePlatformGuard). Each built page then
 * checks its own view permission (rideViewGuard, RIDE_PAGE_PERMISSIONS, TAS-3892); the dashboard
 * isn't guarded (Ride's landing page) and shows the API's 403 itself.
 */
/**
 * TAS-3892: the view permission each built page's API needs. A typed or bookmarked link to a page
 * the admin lacks lands on the "no permission" page (BUG-2496) instead of opening and answering 403.
 * Not guarded: the dashboard (Ride's landing page), tickets (Lfeen's api/tickets, its own
 * permissions) and the "coming soon" pages (no API call).
 */
export const RIDE_PAGE_PERMISSIONS = {
  zones: 'RideZones.View',
  drivers: 'RideDrivers.View',
  trips: 'RideTrips.View',
  pricing: 'RidePricing.View',
  sos: 'RideSafety.View',
  support: 'RideSupport.View',
  finance: 'RideFinance.View',
} as const;

/** Opens the page only with `permission`; with local sample data (no API, every admin manages) it always opens. */
export function rideViewGuard(permission: string, localData = false): CanActivateFn {
  return permissionGuard((perms) => localData || hasPermission(perms, permission));
}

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
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.zones, RIDE_ZONES_LOCAL_DATA)],
    loadComponent: () =>
      import('./pages/zones/ride-zones.component').then((m) => m.RideZonesComponent),
    providers: [{ provide: RideZonesApi, useClass: RIDE_ZONES_LOCAL_DATA ? RideZonesLocalService : RideZonesHttpService }],
    data: pageHeader('d3.ride.nav.pages.zones'),
  },
  {
    // TAS-3726 (A-023): «إدارة الإطلاق والميزات» — a city on / off (zones), its payment methods
    // (launch-flags) and chat / sharing / SOS (city-features). Same permission as the zones page
    // (the relays sit in RideZonesController); sidebar entry added by withRideLaunchFeatures.
    path: 'launch-features',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.zones, RIDE_ZONES_LOCAL_DATA)],
    loadComponent: () =>
      import('./pages/launch-features/ride-launch-features.component').then((m) => m.RideLaunchFeaturesComponent),
    providers: [
      { provide: RideZonesApi, useClass: RIDE_ZONES_LOCAL_DATA ? RideZonesLocalService : RideZonesHttpService },
      { provide: RideLaunchApi, useClass: RIDE_LAUNCH_LOCAL_DATA ? RideLaunchLocalService : RideLaunchHttpService },
    ],
    data: pageHeader('d3.ride.nav.pages.launch-features'),
  },
  {
    // TAS-3518: captain review. The payload's one entry (ride-drivers) shows as two sidebar
    // items: approvals and captains (sidebar.service splitRideDrivers). Each has its list and
    // its review page, so the sidebar keeps the right item lit. This empty-path parent only
    // shares one RideDriversApi between them (local data stays in step); any other path falls
    // through to the routes below.
    path: '',
    providers: [
      { provide: RideDriversApi, useClass: RIDE_DRIVERS_LOCAL_DATA ? RideDriversLocalService : RideDriversHttpService },
      // TAS-3849: the captains view shows who is online now (drivers/live, the live map's API).
      { provide: RideLiveDriversApi, useClass: RIDE_LIVE_LOCAL_DATA ? RideLiveDriversLocalService : RideLiveDriversHttpService },
      // TAS-3849: zone names and the zone filter (api/admin/ride/zones); without its permission the
      // page falls back to the names drivers/live gives.
      { provide: RideZonesApi, useClass: RIDE_ZONES_LOCAL_DATA ? RideZonesLocalService : RideZonesHttpService },
    ],
    children: (['approvals', 'captains'] as const).map((view) => ({
      path: view,
      canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.drivers, RIDE_DRIVERS_LOCAL_DATA)],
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
          // driversView: the captain page (captains) has no previous / next; a request (approvals) keeps them.
          data: { ...pageHeader('d3.ride.drivers.review.pageTitle'), showBack: true, driversView: view },
        },
      ],
    })),
  },
  {
    // TAS-3736: the captain terms of service (sidebar entry added after the captains by
    // sidebar.service withRideDriverTerms). The versions, one version (view / write / publish), a
    // new draft (?from=<version> starts it from that text) and who accepted a version share one
    // RideDriverTermsApi; the admin API relay only (api/admin/ride/driver-terms). Its own path, not
    // under captains/, where the next segment is read as a captain id.
    path: 'captain-terms',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.drivers)],
    providers: [{ provide: RideDriverTermsApi, useClass: RideDriverTermsHttpService }],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/driver-terms/ride-driver-terms.component').then((m) => m.RideDriverTermsComponent),
        data: pageHeader('d3.ride.nav.pages.captain-terms'),
      },
      {
        // Before :version, so "new" isn't read as a version number.
        path: 'new',
        loadComponent: () =>
          import('./pages/driver-terms/editor/ride-driver-terms-editor.component').then((m) => m.RideDriverTermsEditorComponent),
        data: { ...pageHeader('d3.ride.driverTerms.editor.newTitle'), showBack: true },
      },
      {
        path: ':version',
        loadComponent: () =>
          import('./pages/driver-terms/editor/ride-driver-terms-editor.component').then((m) => m.RideDriverTermsEditorComponent),
        data: { ...pageHeader('d3.ride.nav.pages.captain-terms'), showBack: true },
      },
      {
        path: ':version/acceptances',
        loadComponent: () =>
          import('./pages/driver-terms/acceptances/ride-driver-terms-acceptances.component').then((m) => m.RideDriverTermsAcceptancesComponent),
        data: { ...pageHeader('d3.ride.driverTerms.acceptances'), showBack: true },
      },
    ],
  },
  {
    // TAS-3815: the rider terms of use (sidebar entry added after the trips by sidebar.service
    // withRideRiderTerms). Same pages as the captain terms, with their own components and
    // RideRiderTermsApi (api/admin/ride/rider-terms). The relay reads with RideTrips.View (riders
    // have no permission group of their own) and writes with RideTrips.Manage.
    path: 'rider-terms',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.trips)],
    providers: [{ provide: RideRiderTermsApi, useClass: RideRiderTermsHttpService }],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/rider-terms/ride-rider-terms.component').then((m) => m.RideRiderTermsComponent),
        data: pageHeader('d3.ride.nav.pages.rider-terms'),
      },
      {
        // Before :version, so "new" isn't read as a version number.
        path: 'new',
        loadComponent: () =>
          import('./pages/rider-terms/editor/ride-rider-terms-editor.component').then((m) => m.RideRiderTermsEditorComponent),
        data: { ...pageHeader('d3.ride.riderTerms.editor.newTitle'), showBack: true },
      },
      {
        path: ':version',
        loadComponent: () =>
          import('./pages/rider-terms/editor/ride-rider-terms-editor.component').then((m) => m.RideRiderTermsEditorComponent),
        data: { ...pageHeader('d3.ride.nav.pages.rider-terms'), showBack: true },
      },
      {
        path: ':version/acceptances',
        loadComponent: () =>
          import('./pages/rider-terms/acceptances/ride-rider-terms-acceptances.component').then((m) => m.RideRiderTermsAcceptancesComponent),
        data: { ...pageHeader('d3.ride.riderTerms.acceptances'), showBack: true },
      },
    ],
  },
  {
    // TAS-3596: trips (sidebar key ride-trips): the list and one trip's page share one RideTripsApi.
    // TAS-3664: the trip chat and the reports on its messages share one RideTripChatApi.
    path: 'trips',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.trips, RIDE_TRIPS_LOCAL_DATA)],
    providers: [
      { provide: RideTripsApi, useClass: RIDE_TRIPS_LOCAL_DATA ? RideTripsLocalService : RideTripsHttpService },
      // The admin API relay only (TAS-3662).
      { provide: RideTripChatApi, useClass: RideTripChatHttpService },
      // TAS-4113: the trip page's accident records (shown only with RideSafety.View).
      { provide: RideTripAccidentsApi, useClass: RIDE_TRIP_ACCIDENTS_LOCAL_DATA ? RideTripAccidentsLocalService : RideTripAccidentsHttpService },
    ],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/trips/ride-trips.component').then((m) => m.RideTripsComponent),
        data: pageHeader('d3.ride.nav.pages.trips', true),
      },
      {
        // TAS-3664: the "Reports" tab (before :tripId, so "reports" isn't read as a trip id).
        path: 'reports',
        loadComponent: () => import('./pages/trips/reports/ride-trip-chat-reports.component').then((m) => m.RideTripChatReportsComponent),
        data: pageHeader('d3.ride.nav.pages.trips'),
      },
      {
        path: ':tripId',
        loadComponent: () => import('./pages/trips/detail/ride-trip-detail.component').then((m) => m.RideTripDetailComponent),
        data: { ...pageHeader('d3.ride.trips.detail.pageTitle'), showBack: true },
      },
    ],
  },
  {
    // TAS-3674 (A-015): how requests found a captain today (relay api/admin/ride/dispatch-monitor).
    path: 'dispatch',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.trips, RIDE_ADMIN_SCREENS_LOCAL_DATA)],
    loadComponent: () => import('./pages/dispatch/ride-dispatch.component').then((m) => m.RideDispatchComponent),
    providers: [rideAdminScreensProvider],
    data: pageHeader('d3.ride.nav.pages.dispatch'),
  },
  {
    // TAS-3674 / TAS-3728 (A-012): captains' documents expired or expiring, read from the relay
    // api/admin/ride/document-expiry (RideDrivers.View).
    path: 'document-expiry',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.drivers)],
    loadComponent: () => import('./pages/document-expiry/ride-document-expiry.component').then((m) => m.RideDocumentExpiryComponent),
    providers: [{ provide: RideDocumentExpiryApi, useClass: RideDocumentExpiryHttpService }],
    data: pageHeader('d3.ride.nav.pages.document-expiry'),
  },
  {
    // TAS-3674 / TAS-3728 (A-019): one trip priced by the rules in force now, read from the relay
    // api/admin/ride/pricing-rules/simulate (RidePricing.View). Its own path under pricing, like commission.
    path: 'pricing/simulation',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.pricing)],
    loadComponent: () => import('./pages/price-simulation/ride-price-simulation.component').then((m) => m.RidePriceSimulationComponent),
    providers: [{ provide: RideFareSimulationApi, useClass: RideFareSimulationHttpService }],
    data: pageHeader('d3.ride.nav.pages.price-simulation'),
  },
  {
    // TAS-3674 (A-021): the platform's payment methods and the card gateway (relay
    // api/admin/ride/payment-settings). A city's own methods stay on launch-features.
    path: 'payment-settings',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.finance, RIDE_ADMIN_SCREENS_LOCAL_DATA)],
    loadComponent: () => import('./pages/payment-settings/ride-payment-settings.component').then((m) => m.RidePaymentSettingsComponent),
    providers: [rideAdminScreensProvider],
    data: pageHeader('d3.ride.nav.pages.payment-settings'),
  },
  {
    // TAS-3687: Lfeen's commission (sidebar «العمولة», added after ride-pricing by sidebar.service
    // withRideCommission). Its own path under pricing, so the pricing route stays as it was.
    path: 'pricing/commission',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.pricing, RIDE_COMMISSION_LOCAL_DATA)],
    loadComponent: () => import('./pages/commission/ride-commission.component').then((m) => m.RideCommissionComponent),
    providers: [{ provide: RideCommissionApi, useClass: RIDE_COMMISSION_LOCAL_DATA ? RideCommissionLocalService : RideCommissionHttpService }],
    data: pageHeader('d3.ride.nav.pages.commission'),
  },
  {
    // TAS-3685 (A-022): cancellation & waiting fees (RidePricing.View / .Manage), relay
    // api/admin/ride/trip-fee-rules. Sidebar entry added after commission by withRideTripFees.
    path: 'pricing/trip-fees',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.pricing)],
    loadComponent: () => import('./pages/trip-fees/ride-trip-fees.component').then((m) => m.RideTripFeesComponent),
    providers: [rideMoneyProvider],
    data: pageHeader('d3.ride.nav.pages.trip-fees'),
  },
  {
    // TAS-3596: trip prices (sidebar key ride-pricing): versions per zone and category.
    path: 'pricing',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.pricing, RIDE_PRICING_LOCAL_DATA)],
    loadComponent: () => import('./pages/pricing/ride-pricing.component').then((m) => m.RidePricingComponent),
    providers: [{ provide: RidePricingApi, useClass: RIDE_PRICING_LOCAL_DATA ? RidePricingLocalService : RidePricingHttpService }],
    data: pageHeader('d3.ride.nav.pages.pricing'),
  },
  {
    // TAS-3659: SOS reports (sidebar key ride-safety). The list and one report's page share one
    // RideSafetyApi; the report's page also ends a trip for emergency through RideTripsApi.
    path: 'sos',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.sos, RIDE_SAFETY_LOCAL_DATA)],
    providers: [
      { provide: RideSafetyApi, useClass: RIDE_SAFETY_LOCAL_DATA ? RideSafetyLocalService : RideSafetyHttpService },
      { provide: RideTripsApi, useClass: RIDE_TRIPS_LOCAL_DATA ? RideTripsLocalService : RideTripsHttpService },
      // TAS-4113: the photos of the accident records shown in a report's details.
      { provide: RideTripAccidentsApi, useClass: RIDE_TRIP_ACCIDENTS_LOCAL_DATA ? RideTripAccidentsLocalService : RideTripAccidentsHttpService },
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
  {
    // TAS-3542: live operations map (sidebar key ride-live-drivers): working captains on the map.
    // Read only; a busy captain's trip comes from RideTripsApi.
    path: 'operations-map',
    // drivers/live needs RideDrivers.View.
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.drivers, RIDE_LIVE_LOCAL_DATA)],
    loadComponent: () => import('./pages/live-map/ride-live-map.component').then((m) => m.RideLiveMapComponent),
    providers: [
      { provide: RideLiveDriversApi, useClass: RIDE_LIVE_LOCAL_DATA ? RideLiveDriversLocalService : RideLiveDriversHttpService },
      { provide: RideTripsApi, useClass: RIDE_TRIPS_LOCAL_DATA ? RideTripsLocalService : RideTripsHttpService },
    ],
    data: pageHeader('d3.ride.nav.pages.operations-map', true),
  },
  {
    // TAS-4211: the demand map (sidebar key ride-demand-map): squares of the city where riders wait for
    // more captains than are around, from the relay api/admin/ride/demand-map (RideTrips.View). Read only.
    path: 'demand-map',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.trips)],
    loadComponent: () => import('./pages/demand-map/ride-demand-map.component').then((m) => m.RideDemandMapComponent),
    providers: [{ provide: RideDemandMapApi, useClass: RideDemandMapHttpService }],
    data: pageHeader('d3.ride.nav.pages.demand-map', true),
  },
  {
    // TAS-3673: lost items & complaints after a trip (sidebar key ride-support). The list and one
    // case's page share one RideSupportApi; the case's page opens the trip's chat (RideTripChatApi).
    path: 'support',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.support, RIDE_SUPPORT_LOCAL_DATA)],
    providers: [
      { provide: RideSupportApi, useClass: RIDE_SUPPORT_LOCAL_DATA ? RideSupportLocalService : RideSupportHttpService },
      { provide: RideTripChatApi, useClass: RideTripChatHttpService },
      // TAS-3679: the "Rating disputes" tab (?tab=disputes) and one dispute's page.
      { provide: RideRatingDisputesApi, useClass: RIDE_RATING_DISPUTES_LOCAL_DATA ? RideRatingDisputesLocalService : RideRatingDisputesHttpService },
      // TAS-3734: the "Car or captain mismatch" tab (?tab=mismatch), read-only; the relay only.
      { provide: RideTripMismatchApi, useClass: RideTripMismatchHttpService },
      // TAS-4090: the "Refund requests" tab (?tab=refunds) and one request's page.
      { provide: RideTripRefundsApi, useClass: RIDE_TRIP_REFUNDS_LOCAL_DATA ? RideTripRefundsLocalService : RideTripRefundsHttpService },
    ],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/support/ride-support.component').then((m) => m.RideSupportComponent),
        data: pageHeader('d3.ride.nav.pages.support'),
      },
      {
        // Before :caseId, which would take "disputes" as a case id.
        path: 'disputes/:disputeId',
        loadComponent: () =>
          import('./pages/support/disputes/detail/ride-rating-dispute-detail.component').then((m) => m.RideRatingDisputeDetailComponent),
        data: { ...pageHeader('d3.ride.support.disputes.detail.pageTitle'), showBack: true },
      },
      {
        // TAS-4090: before :caseId too, which would take "refunds" as a case id.
        path: 'refunds/:refundId',
        loadComponent: () =>
          import('./pages/support/refunds/detail/ride-trip-refund-detail.component').then((m) => m.RideTripRefundDetailComponent),
        data: { ...pageHeader('d3.ride.support.refunds.detail.pageTitle'), showBack: true },
      },
      {
        path: ':caseId',
        loadComponent: () => import('./pages/support/detail/ride-support-detail.component').then((m) => m.RideSupportDetailComponent),
        data: { ...pageHeader('d3.ride.support.detail.pageTitle'), showBack: true },
      },
    ],
  },
  {
    // TAS-3545: «دعم لفين رايد» — the captains' support tickets (GET api/tickets?source=DriverApp,
    // sidebar entry added before ride-support by sidebar.service withRideTickets). One ticket opens
    // the complaints screen's own ticket page under this route (it reads :id and goes back with
    // '../'), so reply / close / priority / assignment are the very same as for any ticket.
    path: 'tickets',
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/tickets/ride-tickets.component').then((m) => m.RideTicketsComponent),
        data: pageHeader('d3.ride.nav.pages.tickets'),
      },
      {
        path: ':id',
        loadComponent: () =>
          import('../../pages-d3/complaint-management/components/host-complaint-detail/host-complaint-detail.component')
            .then((m) => m.HostComplaintDetailComponent),
        data: { ...pageHeader('d3.ride.tickets.detailTitle'), showBack: true },
      },
    ],
  },
  {
    // TAS-3724 (A-024): the finance overview (RideFinance.View, read only). Relay api/admin/ride/finance-dashboard.
    path: 'finance',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.finance, RIDE_FINANCE_LOCAL_DATA)],
    loadComponent: () => import('./pages/finance/ride-finance.component').then((m) => m.RideFinanceComponent),
    providers: [rideFinanceProvider],
    data: pageHeader('d3.ride.nav.pages.finance', true),
  },
  {
    // TAS-3724 (A-037): the four CSV reports (…/finance-dashboard/export/{kind}) and the fare by payment method.
    path: 'financial-reports',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.finance, RIDE_FINANCE_LOCAL_DATA)],
    loadComponent: () => import('./pages/finance-reports/ride-finance-reports.component').then((m) => m.RideFinanceReportsComponent),
    providers: [rideFinanceProvider],
    data: pageHeader('d3.ride.nav.pages.financial-reports'),
  },
  {
    // TAS-3725 (A-025 / A-026): electronic payment links through Lfeen Payments (RideFinance.View, read only).
    // The list and one payment's page share one RidePaymentsApi; the admin API relay only (api/admin/ride/payments).
    path: 'payments',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.finance)],
    providers: [{ provide: RidePaymentsApi, useClass: RidePaymentsHttpService }],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/payments/ride-payments.component').then((m) => m.RidePaymentsComponent),
        data: pageHeader('d3.ride.payments.title'),
      },
      {
        path: ':paymentId',
        loadComponent: () => import('./pages/payments/detail/ride-payment-detail.component').then((m) => m.RidePaymentDetailComponent),
        data: { ...pageHeader('d3.ride.payments.detail.pageTitle'), showBack: true },
      },
    ],
  },
  {
    // TAS-3725 (A-035): the daily reconciliation of Ride's payments against Lfeen Payments (read only).
    path: 'reconciliation',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.finance)],
    providers: [{ provide: RidePaymentsApi, useClass: RidePaymentsHttpService }],
    loadComponent: () =>
      import('./pages/payments/reconciliation/ride-payments-reconciliation.component').then((m) => m.RidePaymentsReconciliationComponent),
    data: pageHeader('d3.ride.payments.recon.title'),
  },
  {
    // TAS-3739: «إقرارات الدفع» — riders' payment declarations that differ from the captain's
    // (RideSupport.View, read only; sidebar entry added by sidebar.service withRidePaymentDeclarations).
    // The admin API relay only (api/admin/ride/payment-declarations).
    path: 'payment-declarations',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.support)],
    providers: [{ provide: RidePaymentDeclarationsApi, useClass: RidePaymentDeclarationsHttpService }],
    loadComponent: () =>
      import('./pages/payment-declarations/ride-payment-declarations.component').then((m) => m.RidePaymentDeclarationsComponent),
    data: pageHeader('d3.ride.nav.pages.payment-declarations'),
  },
  {
    // TAS-3709: «صندوق لفين رايد المالي» (RideFinance.View): captains' ledgers, riders' debts and debt
    // limits as tabs (?tab=), and one captain's ledger (A-031). Both share one RideMoneyApi.
    path: 'money',
    canActivate: [rideViewGuard(RIDE_PAGE_PERMISSIONS.finance)],
    providers: [rideMoneyProvider],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/money/ride-money.component').then((m) => m.RideMoneyComponent),
        data: pageHeader('d3.ride.nav.pages.money'),
      },
      {
        path: 'captains/:driverId',
        loadComponent: () => import('./pages/money/ledger/ride-driver-ledger.component').then((m) => m.RideDriverLedgerComponent),
        data: { ...pageHeader('d3.ride.money.ledger.pageTitle'), showBack: true },
      },
    ],
  },
  {
    // BUG-5194: the full notifications inbox opened from Ride's bell. The same page as Lfeen's
    // /d3/notifications; under /d3/ride the open platform stays Ride, so the inbox reads platform=ride
    // and the sidebar stays Ride's.
    path: 'notifications',
    canActivate: [pageFlagGuard('notifications')],
    loadComponent: () =>
      import('../../pages-d3/notifications/notifications.component').then((m) => m.NotificationsComponent),
    data: { ...pageHeader('d3.notifications.pageTitle'), showBack: true },
  },
  // The design's "Lost items & complaints" page is the same page.
  { path: 'lost-items', pathMatch: 'full', redirectTo: 'support' },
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
