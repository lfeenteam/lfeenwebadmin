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
