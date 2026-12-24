import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, ViewChild, effect, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { map, startWith } from 'rxjs/operators';
import { TablerIconsModule } from 'angular-tabler-icons';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RIDE_ZONE_RULES, RideZone } from '../../../interfaces/ride-zones.model';

/** The zone circle being drawn or edited in the form (centre + radius in metres). */
export interface RideZoneCircle {
  lat: number;
  lng: number;
  radiusMeters: number;
}

/** A place name from Google's reverse geocoding; either may be empty when Google has none. */
export interface RideZonePlaceName {
  nameAr: string;
  nameEn: string;
}

/** The most useful name for a zone: the most specific address part Google has, in this order. */
const PLACE_TYPES = ['sublocality_level_1', 'sublocality', 'locality', 'administrative_area_level_2', 'administrative_area_level_1'];

/**
 * The site's black-and-white palette (same dark as the building location marker); Google needs
 * hex. Active = ink, stopped = light grey; the picked zone is told apart by a thicker ring, a
 * stronger fill and the building marker.
 */
const COLORS = { active: '#111110', stopped: '#A8A29E', picked: '#111110' };

/** Saudi Arabia, shown until there is something to fit. */
const DEFAULT_CENTER = { lat: 23.9, lng: 45.1 };
const DEFAULT_ZOOM = 5;
const DEFAULT_RADIUS_METERS = 10_000;
/** Closest zoom when opening a zone to edit, so a small zone (0.5 km) still shows a ring to drag. */
const EDIT_FIT_MAX_ZOOM = 14;

/** Distance in km between two points (equirectangular; plenty for zones up to 200 km). */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const x = (aLng - bLng) * 111.32 * Math.cos(((aLat + bLat) / 2) * Math.PI / 180);
  const y = (aLat - bLat) * 110.57;
  return Math.hypot(x, y);
}

/** The name of the most specific place among the geocoder's results (district, city, region). */
function placeName(results: any[]): string {
  for (const type of PLACE_TYPES) {
    for (const r of results) {
      const part = (r.address_components ?? []).find((c: any) => (c.types ?? []).includes(type));
      if (part?.long_name) return String(part.long_name).trim();
    }
  }
  return '';
}

/** The building location map's marker (review-location): a dark rounded square with a pin. */
function pinIcon(google: any): any {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
      <circle cx="60" cy="60" r="46" fill="#111110" opacity="0.08"/>
      <circle cx="60" cy="60" r="46" fill="none" stroke="#111110" stroke-opacity="0.12" stroke-width="1"/>
      <rect x="38" y="38" width="44" height="44" rx="14" fill="#141414" stroke="#ffffff" stroke-width="2"/>
      <path fill="#ffffff" transform="translate(48 48)" d="M12 2c4.418 0 8 3.358 8 7.5c0 3.038 -1.998 6.706 -5.997 11.007a2.13 2.13 0 0 1 -3.001 .003c-4.002 -4.304 -6.002 -7.973 -6.002 -11.01c0 -4.142 3.582 -7.5 8 -7.5zM12 6a3 3 0 1 0 0 6a3 3 0 0 0 0 -6z"/>
    </svg>`;
  return {
    url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
    scaledSize: new google.maps.Size(84, 84),
    anchor: new google.maps.Point(42, 42),
    labelOrigin: new google.maps.Point(42, -4),
  };
}

/** A small dot for a zone's centre. */
function dotIcon(google: any, color: string): any {
  return {
    path: google.maps.SymbolPath.CIRCLE,
    scale: 5,
    fillColor: color,
    fillOpacity: 1,
    strokeColor: '#ffffff',
    strokeWeight: 2,
    labelOrigin: new google.maps.Point(0, -4.2),
  };
}

interface Shape { circle: any; marker: any; pulse: any | null }

/**
 * Lfeen Ride zones on Google Maps (TAS-3541), same look as the building location map:
 * Google's own map, no default UI, our zoom buttons.
 * - `overview` (the zones page, design A-016): every zone as a circle — ink active, light grey
 *   dashed stopped, dark picked — with its name; active zones pulse softly. Picking a zone
 *   (here or in the list) zooms to it; letting go shows every zone again.
 * - `picker` (the add / edit dialog): the other zones faint; a click moves the centre and the
 *   circle can be dragged and resized; every change is emitted as `circleChange`.
 * If the SDK can't load, a message shows instead; the rest of the page keeps working.
 */
@Component({
  selector: 'app-ride-zones-map',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-zones-map.component.html',
  styleUrl: './ride-zones-map.component.scss',
})
export class RideZonesMapComponent implements AfterViewInit, OnDestroy {
  private loader = inject(GoogleMapsLoaderService);
  private zone = inject(NgZone);
  private translate = inject(TranslateService);
  /** The page language, so the zone names on the map follow it (and redraw when it changes). */
  private readonly lang = toSignal(
    this.translate.onLangChange.pipe(map((e) => e.lang), startWith(this.translate.currentLang)),
    { initialValue: this.translate.currentLang }
  );

  readonly mode = input<'overview' | 'picker'>('overview');
  readonly zones = input<RideZone[]>([]);
  /** overview: the picked zone (the map zooms to it) and the one under the pointer in the list. */
  readonly selectedCode = input<string | null>(null);
  readonly hoverCode = input<string | null>(null);
  /** picker: the zone being edited (left out of the faint ones) and the form's circle. */
  readonly editingCode = input<string | null>(null);
  readonly circle = input<RideZoneCircle | null>(null);
  readonly ariaLabel = input<string>('');

  readonly zoneSelect = output<string>();
  readonly circleChange = output<RideZoneCircle>();
  /** picker: the place name (Arabic and English) where the admin clicked or dropped the centre. */
  readonly placeNamed = output<RideZonePlaceName>();

  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');

  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLDivElement>;

  private google: any = null;
  private map: any = null;
  private shapes = new Map<string, Shape>();
  private draft: any = null;
  private pin: any = null;
  private syncing = false;
  private fitted = false;
  /**
   * Edit dialog (BUG-4623): the map opens on the edited zone's circle. Kept apart from `fitted`,
   * which an earlier fit on the other zones may already have set.
   */
  private draftFitted = false;
  /** The admin has touched the map (drag, zoom, click, keys): no more automatic re-fits. */
  private touched = false;
  /** Re-fits the edited circle while the dialog is still settling (size changes, first render). */
  private resizeObserver: ResizeObserver | null = null;
  private lastSize = '';
  private picked: string | null = null;
  /** Ignores a slow name lookup once the admin has clicked somewhere else. */
  private nameTicket = 0;
  private raf = 0;
  private lastFrame = 0;
  private listeners: any[] = [];
  private reduceMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    effect(() => {
      const zones = this.zones();
      const selected = this.selectedCode();
      const hover = this.hoverCode();
      const editing = this.editingCode();
      const circle = this.circle();
      this.lang();
      if (this.state() !== 'ready') return;
      if (this.mode() === 'overview') this.drawOverview(zones, selected, hover);
      else this.drawPicker(zones, editing, circle);
    });
  }

  ngAfterViewInit(): void {
    this.loader
      .load()
      .then(() => this.zone.run(() => this.init()))
      .catch(() => this.zone.run(() => this.state.set('failed')));
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.raf);
    this.listeners.forEach((l) => l?.remove?.());
    this.resizeObserver?.disconnect();
    this.shapes.forEach((s) => this.remove(s));
    this.draft?.setMap(null);
    this.pin?.setMap(null);
  }

  retry(): void {
    this.state.set('loading');
    this.ngAfterViewInit();
  }

  zoomIn(): void {
    this.touched = true;
    this.map?.setZoom((this.map.getZoom() ?? DEFAULT_ZOOM) + 1);
  }

  zoomOut(): void {
    this.touched = true;
    this.map?.setZoom((this.map.getZoom() ?? DEFAULT_ZOOM) - 1);
  }

  /** Every zone (overview) or the circle being drawn (picker). */
  fitAll(): void {
    if (!this.map) return;
    const circles = this.mode() === 'picker' && this.draft ? [this.draft] : Array.from(this.shapes.values()).map((s) => s.circle);
    if (circles.length) this.fitTo(circles);
    else {
      this.map.setCenter(DEFAULT_CENTER);
      this.map.setZoom(DEFAULT_ZOOM);
    }
  }

  private init(): void {
    this.google = (window as any).google;
    if (!this.google?.maps) {
      this.state.set('failed');
      return;
    }
    this.map = new this.google.maps.Map(this.canvas.nativeElement, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      disableDefaultUI: true,
      zoomControl: false,
      clickableIcons: false,
      gestureHandling: 'cooperative',
      keyboardShortcuts: true,
    });
    if (this.mode() === 'picker') {
      this.listeners.push(
        this.map.addListener('click', (e: any) => {
          this.emit({ lat: e.latLng.lat(), lng: e.latLng.lng(), radiusMeters: this.circle()?.radiusMeters ?? DEFAULT_RADIUS_METERS });
          this.namePlace(e.latLng.lat(), e.latLng.lng());
        })
      );
      this.watchSettling();
    } else if (!this.reduceMotion) {
      this.zone.runOutsideAngular(() => this.animatePulses());
    }
    this.state.set('ready');
  }

  // ── Overview ────────────────────────────────────────────────────────────────

  /** The zone's name in the page language (the other one if that is empty). */
  private nameOf(z: RideZone): string {
    return (this.lang() === 'en' ? z.nameEn || z.nameAr : z.nameAr || z.nameEn) ?? '';
  }

  private drawOverview(zones: RideZone[], selected: string | null, hover: string | null): void {
    const g = this.google.maps;
    const seen = new Set<string>();
    const focus = zones.find((z) => z.code === (hover || selected)) ?? null;

    for (const z of zones) {
      seen.add(z.code);
      const on = z.code === selected || z.code === hover;
      const color = on ? COLORS.picked : z.isActive ? COLORS.active : COLORS.stopped;
      const center = { lat: z.centerLatitude, lng: z.centerLongitude };
      let shape = this.shapes.get(z.code);
      if (!shape) {
        const circle = new g.Circle({ map: this.map, clickable: true });
        const marker = new g.Marker({ map: this.map, clickable: true, optimized: false });
        const pick = () => this.zone.run(() => this.zoneSelect.emit(z.code));
        circle.addListener('click', pick);
        marker.addListener('click', pick);
        shape = { circle, marker, pulse: null };
        this.shapes.set(z.code, shape);
      }
      shape.circle.setOptions({
        center,
        radius: z.radiusMeters,
        fillColor: color,
        fillOpacity: on ? 0.18 : z.isActive ? 0.08 : 0.06,
        strokeColor: color,
        strokeOpacity: on ? 1 : z.isActive ? 0.7 : 0.9,
        strokeWeight: on ? 3 : 1.5,
        zIndex: on ? 3 : z.isActive ? 2 : 1,
      });

      // A zone inside a bigger one (an airport inside a city) shows its name only while picked;
      // the bigger one hides its name then, so the two never collide.
      const nested = this.insideAnother(z, zones);
      const holdsFocus = !!focus && focus !== z && this.insideAnother(focus, zones) && this.contains(z, focus);
      const showLabel = nested ? on : !holdsFocus;
      const name = this.nameOf(z);
      shape.marker.setOptions({
        position: center,
        title: name,
        zIndex: on ? 30 : 20,
        icon: z.code === selected ? pinIcon(this.google) : dotIcon(this.google, z.isActive ? COLORS.active : COLORS.stopped),
        label: showLabel ? { text: name, className: on ? 'rz-map-label is-on' : 'rz-map-label' } : null,
      });

      const wantsPulse = z.isActive && !on && !this.reduceMotion;
      if (wantsPulse && !shape.pulse) {
        shape.pulse = new g.Circle({ map: this.map, clickable: false, fillOpacity: 0, strokeColor: COLORS.active, strokeWeight: 2, zIndex: 0 });
      } else if (!wantsPulse && shape.pulse) {
        shape.pulse.setMap(null);
        shape.pulse = null;
      }
      shape.pulse?.setOptions({ center });
    }

    for (const [code, shape] of this.shapes) {
      if (!seen.has(code)) {
        this.remove(shape);
        this.shapes.delete(code);
      }
    }

    // Zoom to the picked zone; back to every zone when it is let go.
    if (selected !== this.picked) {
      this.picked = selected;
      const target = selected ? this.shapes.get(selected) : undefined;
      if (target) this.fitTo([target.circle], 11);
      else if (this.fitted) this.fitAll();
    }
    if (!this.fitted && zones.length) {
      this.fitted = true;
      if (!selected) this.fitAll();
    }
  }

  /** Active zones breathe: a ring grows from the edge and fades (off when motion is reduced). */
  private animatePulses(): void {
    const PERIOD = 2600;
    const tick = (t: number) => {
      this.raf = requestAnimationFrame(tick);
      if (t - this.lastFrame < 40) return;
      this.lastFrame = t;
      const k = (t % PERIOD) / PERIOD;
      for (const shape of this.shapes.values()) {
        if (!shape.pulse) continue;
        shape.pulse.setOptions({ radius: shape.circle.getRadius() * (1 + 0.6 * k), strokeOpacity: 0.35 * (1 - k) });
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  // ── Picker ──────────────────────────────────────────────────────────────────

  private drawPicker(zones: RideZone[], editing: string | null, circle: RideZoneCircle | null): void {
    const g = this.google.maps;
    const seen = new Set<string>();
    for (const z of zones) {
      if (z.code === editing) continue;
      seen.add(z.code);
      let shape = this.shapes.get(z.code);
      if (!shape) {
        shape = { circle: new g.Circle({ map: this.map, clickable: false }), marker: null, pulse: null };
        this.shapes.set(z.code, shape);
      }
      shape.circle.setOptions({
        center: { lat: z.centerLatitude, lng: z.centerLongitude },
        radius: z.radiusMeters,
        fillColor: COLORS.stopped,
        fillOpacity: 0.08,
        strokeColor: COLORS.stopped,
        strokeOpacity: 0.5,
        strokeWeight: 1,
        zIndex: 1,
      });
    }
    for (const [code, shape] of this.shapes) {
      if (!seen.has(code)) {
        this.remove(shape);
        this.shapes.delete(code);
      }
    }

    if (!circle) {
      this.draft?.setMap(null);
      this.pin?.setMap(null);
      this.draft = this.pin = null;
      if (!this.fitted && this.shapes.size) {
        this.fitted = true;
        this.fitAll();
      }
      return;
    }

    this.syncing = true;
    if (!this.draft) {
      this.draft = new g.Circle({
        map: this.map,
        editable: true,
        draggable: true,
        fillColor: COLORS.picked,
        fillOpacity: 0.12,
        strokeColor: COLORS.picked,
        strokeWeight: 2,
        zIndex: 5,
      });
      this.pin = new g.Marker({ map: this.map, clickable: false, optimized: false, icon: pinIcon(this.google), zIndex: 6 });
      const push = () => {
        const c = this.draft.getCenter();
        this.pin.setPosition(c);
        if (this.syncing) return;
        this.emit({ lat: c.lat(), lng: c.lng(), radiusMeters: this.draft.getRadius() });
      };
      this.listeners.push(
        this.draft.addListener('center_changed', push),
        this.draft.addListener('radius_changed', push),
        // Name the place once the circle is dropped somewhere new (not on every move).
        this.draft.addListener('dragend', () => {
          const c = this.draft.getCenter();
          this.namePlace(c.lat(), c.lng());
        })
      );
    }
    const c = this.draft.getCenter();
    if (!c || Math.abs(c.lat() - circle.lat) > 1e-7 || Math.abs(c.lng() - circle.lng) > 1e-7) {
      this.draft.setCenter({ lat: circle.lat, lng: circle.lng });
    }
    // A new Circle has no radius yet (getRadius() is undefined): NaN > 0.5 is false, so check it
    // explicitly, or the circle is never drawn and has no bounds to fit (BUG-4623).
    const r = this.draft.getRadius();
    if (!Number.isFinite(r) || Math.abs(r - circle.radiusMeters) > 0.5) this.draft.setRadius(circle.radiusMeters);
    this.pin.setPosition(this.draft.getCenter());
    this.syncing = false;

    if (editing && !this.draftFitted) {
      // Edit: open on the zone's own circle, whatever was fitted before (BUG-4623).
      this.draftFitted = this.fitted = true;
      this.fitDraft();
    } else if (!this.fitted) {
      this.fitted = true;
      this.fitTo([this.draft]);
    } else if (!this.map.getBounds()?.contains(this.draft.getCenter())) {
      this.map.panTo(this.draft.getCenter());
    }
  }

  /**
   * Looks up the place's name in Arabic and English (Google reverse geocoding, one request per
   * language) and emits it. Only the latest click counts. Any failure (Geocoding not enabled on
   * the key, no result, offline) is silent: the admin types the names.
   */
  private namePlace(lat: number, lng: number): void {
    const g = this.google?.maps;
    if (!g?.Geocoder) return;
    const geocoder = new g.Geocoder();
    const ticket = ++this.nameTicket;
    const lookup = (language: 'ar' | 'en') =>
      geocoder
        .geocode({ location: { lat, lng }, language })
        .then((res: any) => placeName(res?.results ?? []))
        .catch(() => '');
    Promise.all([lookup('ar'), lookup('en')]).then(([nameAr, nameEn]) => {
      if (ticket !== this.nameTicket || (!nameAr && !nameEn)) return;
      this.zone.run(() => this.placeNamed.emit({ nameAr, nameEn }));
    });
  }

  private emit(value: RideZoneCircle): void {
    const radiusMeters = Math.round(
      Math.min(RIDE_ZONE_RULES.radiusMaxMeters, Math.max(RIDE_ZONE_RULES.radiusMinMeters, value.radiusMeters))
    );
    this.zone.run(() => this.circleChange.emit({ lat: +value.lat.toFixed(6), lng: +value.lng.toFixed(6), radiusMeters }));
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  /** Fits the edited zone's circle so it shows whole and its edge can be dragged. */
  private fitDraft(): void {
    if (this.draft && this.map) this.fitTo([this.draft], EDIT_FIT_MAX_ZOOM);
  }

  /**
   * The dialog is still opening when the map is built, so its first fit can land before the map
   * has its final size. Until the admin touches the map, fit the edited circle again once the
   * map first settles and whenever its size changes (dialog animation, rotation, resize).
   */
  private watchSettling(): void {
    const el = this.canvas.nativeElement;
    const touch = () => (this.touched = true);
    for (const type of ['pointerdown', 'wheel', 'keydown'] as const) {
      el.addEventListener(type, touch, { capture: true, passive: true });
      this.listeners.push({ remove: () => el.removeEventListener(type, touch, { capture: true }) });
    }
    const refit = () => {
      if (this.draftFitted && !this.touched) this.fitDraft();
    };
    this.google.maps.event.addListenerOnce(this.map, 'idle', refit);
    if (typeof ResizeObserver === 'undefined' || this.resizeObserver) return;
    // The size the map was built with; only a real change (or 0×0 → a size) re-fits.
    this.lastSize = `${el.clientWidth}x${el.clientHeight}`;
    this.resizeObserver = new ResizeObserver(() => {
      const size = `${el.clientWidth}x${el.clientHeight}`;
      if (size === this.lastSize || !el.clientWidth || !el.clientHeight) return;
      this.lastSize = size;
      refit();
    });
    this.resizeObserver.observe(el);
  }

  private fitTo(circles: any[], maxZoom = 12): void {
    // A circle without a centre or radius has no bounds (null), and union(null) throws.
    const parts = circles.map((c) => c.getBounds()).filter(Boolean);
    if (!parts.length) return;
    const bounds = new this.google.maps.LatLngBounds();
    parts.forEach((b) => bounds.union(b));
    this.map.fitBounds(bounds, 48);
    this.google.maps.event.addListenerOnce(this.map, 'idle', () => {
      if (this.map.getZoom() > maxZoom) this.map.setZoom(maxZoom);
    });
  }

  private contains(outer: RideZone, inner: RideZone): boolean {
    return distanceKm(outer.centerLatitude, outer.centerLongitude, inner.centerLatitude, inner.centerLongitude) < outer.radiusMeters / 1000;
  }

  private insideAnother(z: RideZone, zones: RideZone[]): boolean {
    return zones.some((o) => o !== z && o.radiusMeters > z.radiusMeters && this.contains(o, z));
  }

  private remove(shape: Shape): void {
    shape.circle?.setMap(null);
    shape.marker?.setMap(null);
    shape.pulse?.setMap(null);
  }
}
