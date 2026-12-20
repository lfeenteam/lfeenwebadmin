# Driver app

Everything that belongs only to the driver app lives in this folder. The admin pages stay in `pages-d3/`; code used by more than one app stays in dashboard3's shared `services/` and `interfaces/`.

```
apps/drivers/
├── drivers.routes.ts   routes under /:lang/d3/drivers (loaded once from app.routes.ts)
├── pages/              one folder per page (overview, trips, drivers-list, ...)
├── components/         components used only by driver pages
├── services/           driver API services
└── interfaces/         driver models
```

- Add a page: create `pages/<page>/` and register it in `drivers.routes.ts`, not in `app.routes.ts`.
- The whole app is behind the `drivers` flag in `config/page-flags.ts`. It stays `false` until the backend endpoints are ready.
- The driver app's version and maintenance settings are not here. They stay in the admin's Control Center (`pages-d3/control-center`) with the other apps.
- A future app (flights, for example) gets its own `apps/<name>/` folder with the same layout.
