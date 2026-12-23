# Lfeen Ride

Lfeen Ride (trips, captains, vehicles) is the admin's second platform, next to Lfeen (stays). Everything that belongs only to Ride lives in this folder. The Lfeen admin pages stay in `pages-d3/`; code used by both platforms stays in dashboard3's shared `services/` and `interfaces/`.

```
apps/ride/
├── ride.routes.ts      routes under /:lang/d3/ride (loaded once from app.routes.ts)
├── ride-nav.ts         Ride's sidebar sections and pages
├── pages/              one folder per page (dashboard, coming-soon, ...)
├── components/         components used only by Ride pages
├── services/           Ride API services
└── interfaces/         Ride models
```

Shared pieces outside this folder:

- `services/platform.service.ts`: the current platform, the last one used, and where sign-in lands.
- `components/dashboard3/platform-switcher`: the switcher at the top of the sidebar.
- `pages-d3/platform-picker`: the picker shown after sign-in (`/d3/platforms`, outside the sidebar layout).

Notes:

- Add a page: add it to `ride-nav.ts` (sidebar + a "coming soon" route), then give it its own component in `ride.routes.ts`.
- Everything is behind the `ride` flag in `config/page-flags.ts`. With it off, the admin panel is unchanged.
- Not done yet: permissions (every admin sees both platforms for now), the sidebar coming from `/api/auth/sidebar`, and real data. The dashboard uses `ride-dashboard.sample.ts`.
- The driver app's version and maintenance settings stay in the Lfeen admin's Control Center (`pages-d3/control-center`) with the other apps.
- Trips (`pages/trips`, TAS-3596, sidebar key `ride-trips`): the list (running trips on top, tabs, a Riyadh-day range, search, pages; all in the URL) and one trip at `trips/:tripId` (map of the captain's last location, history, offers, rating, and "Emergency end" with a reason for `RideTrips.Manage`). The global search's `trips?tripId=` link redirects to the trip. Relay `api/admin/ride/trips`; `RIDE_TRIPS_LOCAL_DATA` in `services/ride-trips.service.ts` switches to sample data.
- Prices (`pages/pricing`, TAS-3596, sidebar key `ride-pricing`): current version per category for a zone, the version history, and a side panel to add a version (`RidePricing.Manage`) with a live price preview. Amounts are edited in riyals and sent in halalas. Relay `api/admin/ride/pricing-rules`; `RIDE_PRICING_LOCAL_DATA` switches to sample data.
- Commission (`pages/commission`, TAS-3687, path `pricing/commission`, sidebar «العمولة» added after `ride-pricing` by `withRideCommission` until the payload sends `ride-commission`): a coverage matrix (zones × categories: the commission each cell pays now and the rule it comes from; it opens on the exceptions and folds the rest), the rules grouped by scope with their versions, and a drawer to add a version (`RidePricing.Manage`) showing which cells it changes and an example trip now (relay preview) vs after. Precedence: zone + category, zone, category, platform default (`RIDE_COMMISSION_PRECEDENCE`). Relay `api/admin/ride/commission-rules` (+ `/preview`); `RIDE_COMMISSION_LOCAL_DATA` switches to sample data. The trip page's money card links its rule (`?tab=rules&rule=`).
- Live operations map (`pages/live-map`, TAS-3542, sidebar key `ride-live-drivers`, route `operations-map`): read only. Four counts that filter (online + busy, online, busy, not heard from for 30 s), Google Maps with every working captain (up to 200, newest location first), and a side panel with the chosen captain and their trip (through `RideTripsApi`) or the zones. Reloads every 15 s while visible; a failed reload keeps the last answer. Relay `api/admin/ride/drivers/live` (`RideDrivers.View`); `RIDE_LIVE_LOCAL_DATA` in `services/ride-live-drivers.service.ts` switches to sample data.
- Pickers: dates use the admin's localized `app-single-date-calendar` in a `mat-menu`, and choices use `mat-menu` pills (shared styles in `pages/trips/_trips-ui.scss`), never the browser's own select / date inputs.
- Zones & vehicle categories (`pages/zones`, TAS-3541, sidebar key `ride-zones`): one page with two tabs (`?tab=categories`), zones drawn on Google Maps (`GoogleMapsLoaderService`). It reads `RideZonesApi`; `RIDE_ZONES_LOCAL_DATA` in `services/ride-zones.service.ts` picks local sample data (no backend needed, and every admin can manage) or the admin API relay (`api/admin/ride/zones`, `api/admin/ride/vehicle-categories`, permissions `RideZones.View` / `RideZones.Manage`). It is off: the page calls the relay.
