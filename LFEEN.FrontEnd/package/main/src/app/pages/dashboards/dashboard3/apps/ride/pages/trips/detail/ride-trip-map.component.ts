import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, ViewChild, computed, effect, inject, input, signal } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RideTripLocation, RideTripPoint } from '../../../interfaces/ride-trips.model';

interface MapPoint { lat: number; lng: number }
type PinKind = 'pickup' | 'dropoff' | 'driver';

/** The palette's green-600 / red-600 and ink, as plain colours for Google Maps' SVG markers. */
const PICKUP_COLOR = '#16A34A';
const DROPOFF_COLOR = '#DC2626';
const INK = '#141414';
/** Google Maps' directions blue, so the route reads the way admins know it from Google. */
const ROUTE_COLOR = '#1A73E8';

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** How long the route takes to draw itself, and the captain's car to reach a newer location. */
const DRAW_MS = 900;
const GLIDE_MS = 1200;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Tabler icons (24 × 24, stroke) drawn inside the markers. */
const ICON_PATHS = {
  pickup: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
};

/** The destination: a red map pin with a dark dot, the way Google Maps marks one. */
function destinationPinSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="48" viewBox="0 0 34 48">`
    + `<ellipse cx="17" cy="46" rx="5" ry="1.6" fill="#000000" fill-opacity="0.2"/>`
    + `<path d="M17 45.5S3 30.6 3 17.5a14 14 0 1 1 28 0C31 30.6 17 45.5 17 45.5z" fill="${DROPOFF_COLOR}" stroke="#A51C1C" stroke-width="1.5"/>`
    + `<circle cx="17" cy="17.5" r="5.5" fill="#6E1212"/>`
    + `</svg>`;
}

/** The rider at the pickup: a round green badge with a white person, a soft halo around it. */
function riderSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">`
    + `<circle cx="24" cy="24" r="22" fill="${PICKUP_COLOR}" fill-opacity="0.18"/>`
    + `<circle cx="24" cy="24" r="15" fill="${PICKUP_COLOR}" stroke="#ffffff" stroke-width="3"/>`
    + `<g transform="translate(15.6 15.6) scale(0.7)" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON_PATHS.pickup}"/></g>`
    + `</svg>`;
}

/**
 * The captain: a white car seen from above (dark windows, a soft shadow), turned to its heading
 * (0 = north, clockwise). The car's nose points up before turning.
 */
function carSvg(heading: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="52" height="52" viewBox="0 0 52 52">`
    + `<defs><filter id="s" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#000" flood-opacity="0.35"/></filter></defs>`
    + `<g transform="rotate(${Math.round(heading)} 26 26)">`
    + `<g filter="url(#s)">`
    // Body
    + `<path d="M19 9.5 Q26 6 33 9.5 Q36 11 36 16 L36 38 Q36 43.5 31 44.5 Q26 45.5 21 44.5 Q16 43.5 16 38 L16 16 Q16 11 19 9.5 Z" fill="#FFFFFF" stroke="#3A3A38" stroke-width="1.2"/>`
    // Mirrors
    + `<rect x="13.6" y="17" width="3" height="4.2" rx="1.4" fill="#FFFFFF" stroke="#3A3A38" stroke-width="1"/>`
    + `<rect x="35.4" y="17" width="3" height="4.2" rx="1.4" fill="#FFFFFF" stroke="#3A3A38" stroke-width="1"/>`
    + `</g>`
    // Windscreen, roof, rear window
    + `<path d="M19.2 17.5 Q26 14.5 32.8 17.5 L31.6 23.2 Q26 21.8 20.4 23.2 Z" fill="#1F2328"/>`
    + `<rect x="20.6" y="24.4" width="10.8" height="9.6" rx="2.2" fill="#F2F2F0" stroke="#D6D6D2" stroke-width="0.8"/>`
    + `<path d="M20.6 35.4 Q26 36.8 31.4 35.4 L32 39.6 Q26 41.4 20 39.6 Z" fill="#1F2328"/>`
    // Side windows
    + `<path d="M18.4 24.2 L19.8 24.6 L19.8 33.8 L18.4 34.6 Z" fill="#1F2328"/>`
    + `<path d="M33.6 24.2 L32.2 24.6 L32.2 33.8 L33.6 34.6 Z" fill="#1F2328"/>`
    // Headlights
    + `<rect x="19" y="10.2" width="4" height="1.8" rx="0.9" fill="#F4C542"/><rect x="29" y="10.2" width="4" height="1.8" rx="0.9" fill="#F4C542"/>`
    + `</g></svg>`;
}

/** A white label with the captain's name above the car (a dark dot before the name). */
function nameTagSvg(name: string): { svg: string; width: number } {
  const width = Math.max(80, Math.round(name.length * 8.2) + 40);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="34" viewBox="0 0 ${width} 34">`
    + `<defs><filter id="t" x="-20%" y="-40%" width="140%" height="180%"><feDropShadow dx="0" dy="1" stdDeviation="1.5" flood-color="#000" flood-opacity="0.18"/></filter></defs>`
    + `<rect x="2" y="2" width="${width - 4}" height="28" rx="14" fill="#FFFFFF" filter="url(#t)"/>`
    + `<circle cx="${width - 17}" cy="16" r="4" fill="${INK}"/>`
    + `<text x="${width - 27}" y="21" text-anchor="end" direction="rtl" font-family="Cairo, Arial, sans-serif" font-size="13" font-weight="800" fill="#141414">${escapeXml(name)}</text>`
    + `</svg>`;
  return { svg, width };
}

const svgUrl = (svg: string) => `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;

/**
 * Google's own colours (crisp and readable), only the clutter hidden: shops / places, transit and
 * road-number badges, so the trip's pins stand out. (A grey, lightened style looked washed out.)
 */
const MAP_STYLES = [
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
];

/**
 * TAS-3596: the trip on Google Maps: a green pin (person) at the pickup, a red pin (flag) at the
 * drop-off, a line with an arrow from one to the other, and, once it sends its location, the captain
 * (black badge with a car). Framed to show them all. The page works without the map: while it loads,
 * or if it can't, a link opens the trip in Google Maps.
 */
@Component({
  selector: 'app-ride-trip-map',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  template: `
    <div class="rtm">
      <div #canvas class="rtm-canvas" role="img" [attr.aria-label]="'d3.ride.trips.detail.map.aria' | translate"></div>
      @if (state() !== 'ready') {
        <div class="rtm-fallback">
          <i-tabler name="map-pin" class="rtm-icon" aria-hidden="true"></i-tabler>
          <span>{{ (state() === 'failed' ? 'd3.ride.trips.detail.map.failed' : 'd3.ride.trips.detail.map.loading') | translate }}</span>
        </div>
      }
      <a class="rtm-open" [href]="link()" target="_blank" rel="noopener noreferrer">
        <i-tabler name="external-link" class="rtm-open-icon" aria-hidden="true"></i-tabler>{{ 'd3.ride.trips.detail.map.open' | translate }}
      </a>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .rtm { position: relative; height: 320px; overflow: hidden; background: var(--d3-ink-100); }
    .rtm-canvas { position: absolute; inset: 0; }
    .rtm-fallback { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--d3-ink-600); font-size: 13px; }
    .rtm-icon { width: 28px; height: 28px; color: var(--d3-ink-900); }
    .rtm-open { position: absolute; bottom: 12px; inset-inline-end: 12px; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border: 1px solid var(--d3-ink-200); border-radius: 999px; background: var(--d3-ink-0); color: var(--d3-ink-900); font-size: 12px; font-weight: 800; text-decoration: none; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
    .rtm-open:focus-visible { outline: none; box-shadow: var(--d3-focus-ring); }
    .rtm-open-icon { width: 14px; height: 14px; }
    .rtm-icon, .rtm-open-icon { display: inline-flex; line-height: 1; }
    .rtm-icon ::ng-deep svg, .rtm-open-icon ::ng-deep svg { width: 100%; height: 100%; stroke-width: 1.75; }
  `],
})
export class RideTripMapComponent implements AfterViewInit, OnDestroy {
  private loader = inject(GoogleMapsLoaderService);
  private translate = inject(TranslateService);
  private zone = inject(NgZone);

  readonly pickup = input<RideTripPoint | null>(null);
  readonly dropoff = input<RideTripPoint | null>(null);
  readonly driver = input<RideTripLocation | null>(null);
  /** Shown in a label above the car. */
  readonly driverName = input<string | null>(null);
  /** The pickup or drop-off the admin is pointing at (its address card): the map goes to it and its pin bounces. */
  readonly highlight = input<'pickup' | 'dropoff' | null>(null);
  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');

  private readonly points = computed(() => ({
    pickup: toPoint(this.pickup()),
    dropoff: toPoint(this.dropoff()),
    driver: toPoint(this.driver()),
  }));

  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLDivElement>;
  private map: any = null;
  private markers: Record<PinKind, any> = { pickup: null, dropoff: null, driver: null };
  private line: any = null;
  private casing: any = null;
  private bubble: any = null;
  private nameTag: any = null;
  /** The captain's last known point and direction (degrees, 0 = north). */
  private lastDriver: MapPoint | null = null;
  private heading = 0;
  private routeKey = '';
  private framed = false;
  /** The view that shows the whole trip, to come back to after pointing at one end. */
  private frameView: { center: any; zoom: number } | null = null;
  private focused = false;
  private drawFrame: number | null = null;
  private glideFrame: number | null = null;
  private dropped = false;

  constructor() {
    // A newer location (the page refreshes running trips) moves the captain.
    effect(() => {
      const p = this.points();
      if (this.map) this.draw(p);
    });
    // Pointing at an address card: go to that end and bounce its pin; leaving it, show the whole trip again.
    effect(() => {
      const kind = this.highlight();
      if (this.map) this.focus(kind);
    });
  }

  private focus(kind: 'pickup' | 'dropoff' | null): void {
    const g = (window as any).google?.maps;
    if (!g || !this.map) return;
    const at = kind ? this.points()[kind] : null;
    if (at) {
      if (!this.focused) this.frameView = { center: this.map.getCenter(), zoom: this.map.getZoom() };
      this.focused = true;
      this.map.panTo(at);
      const marker = this.markers[kind!];
      if (marker && !reducedMotion()) {
        marker.setAnimation(g.Animation.BOUNCE);
        // One bounce (Google's bounce lasts ~700 ms a round).
        setTimeout(() => marker.setAnimation(null), 700);
      }
      return;
    }
    if (this.focused && this.frameView) {
      this.map.panTo(this.frameView.center);
      this.map.setZoom(this.frameView.zoom);
    }
    this.focused = false;
  }

  /** Google Maps directions from pickup to drop-off, else the one point there is. */
  link(): string {
    const p = this.points();
    if (p.pickup && p.dropoff) {
      return `https://www.google.com/maps/dir/?api=1&origin=${p.pickup.lat},${p.pickup.lng}&destination=${p.dropoff.lat},${p.dropoff.lng}`;
    }
    const one = p.driver ?? p.pickup ?? p.dropoff;
    return one ? `https://www.google.com/maps?q=${one.lat},${one.lng}` : 'https://www.google.com/maps';
  }

  ngAfterViewInit(): void {
    this.loader
      .load()
      .then(() => this.zone.run(() => this.init()))
      .catch(() => this.zone.run(() => this.state.set('failed')));
  }

  ngOnDestroy(): void {
    if (this.drawFrame !== null) cancelAnimationFrame(this.drawFrame);
    if (this.glideFrame !== null) cancelAnimationFrame(this.glideFrame);
    Object.values(this.markers).forEach((m) => m?.setMap(null));
    this.line?.setMap(null);
    this.casing?.setMap(null);
    this.bubble?.setMap(null);
    this.nameTag?.setMap(null);
    this.routeKey = 'destroyed';
  }

  private init(): void {
    const g = (window as any).google?.maps;
    if (!g) {
      this.state.set('failed');
      return;
    }
    this.map = new g.Map(this.canvas.nativeElement, {
      center: { lat: 24.7136, lng: 46.6753 },
      zoom: 13,
      disableDefaultUI: true,
      zoomControl: true,
      clickableIcons: false,
      gestureHandling: 'cooperative',
      styles: MAP_STYLES,
    });
    this.state.set('ready');
    this.draw(this.points());
  }

  /**
   * The captain: the white car turned to its heading, with a name label above it. The heading is
   * the relay's (`heading` / `bearing`) when it sends one; otherwise it is worked out from the
   * previous location (the page refreshes running trips), and kept while the car stands still.
   */
  private drawDriver(at: MapPoint | null): void {
    const g = (window as any).google.maps;
    if (!at) {
      this.markers.driver?.setMap(null);
      this.nameTag?.setMap(null);
      this.markers.driver = this.nameTag = null;
      this.lastDriver = null;
      return;
    }
    const sent = this.driver()?.heading;
    const from = this.lastDriver;
    if (sent !== null && sent !== undefined && Number.isFinite(sent)) this.heading = sent;
    else if (from && moved(from, at)) this.heading = bearing(from, at);
    this.lastDriver = at;

    const icon = { url: svgUrl(carSvg(this.heading)), scaledSize: new g.Size(52, 52), anchor: new g.Point(26, 26) };
    if (this.markers.driver) {
      this.markers.driver.setIcon(icon);
      // A newer location: the car drives there (with its name label) instead of jumping.
      if (from && moved(from, at)) this.glide(from, at);
      else this.markers.driver.setPosition(at);
    } else {
      this.markers.driver = new g.Marker({
        position: at, map: this.map, icon, zIndex: 4, optimized: false,
        title: this.driverName() || this.translate.instant('d3.ride.trips.detail.map.driver'),
      });
    }

    const name = (this.driverName() ?? '').trim();
    if (!name) {
      this.nameTag?.setMap(null);
      this.nameTag = null;
      return;
    }
    const tag = nameTagSvg(name);
    // The label sits above the car, clear of it.
    const tagIcon = { url: svgUrl(tag.svg), scaledSize: new g.Size(tag.width, 34), anchor: new g.Point(tag.width / 2, 34 + 24) };
    if (this.nameTag) {
      if (this.glideFrame === null) this.nameTag.setPosition(at);
      this.nameTag.setIcon(tagIcon);
    } else {
      this.nameTag = new g.Marker({ position: at, map: this.map, icon: tagIcon, zIndex: 5, clickable: false, optimized: false });
    }
  }

  /** The car (and its label) driving from one location to the next; a jump with reduced motion. */
  private glide(from: MapPoint, to: MapPoint): void {
    if (this.glideFrame !== null) cancelAnimationFrame(this.glideFrame);
    this.glideFrame = null;
    if (reducedMotion()) {
      this.markers.driver?.setPosition(to);
      this.nameTag?.setPosition(to);
      return;
    }
    const t0 = performance.now();
    this.zone.runOutsideAngular(() => {
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / GLIDE_MS);
        const e = ease(t);
        const at = { lat: from.lat + (to.lat - from.lat) * e, lng: from.lng + (to.lng - from.lng) * e };
        this.markers.driver?.setPosition(at);
        this.nameTag?.setPosition(at);
        this.glideFrame = t < 1 ? requestAnimationFrame(step) : null;
      };
      this.glideFrame = requestAnimationFrame(step);
    });
  }

  private icon(kind: 'pickup' | 'dropoff'): any {
    const g = (window as any).google.maps;
    if (kind === 'pickup') return { url: svgUrl(riderSvg()), scaledSize: new g.Size(48, 48), anchor: new g.Point(24, 24) };
    // The destination pin's tip sits on the point.
    return { url: svgUrl(destinationPinSvg()), scaledSize: new g.Size(26, 37), anchor: new g.Point(13, 35) };
  }

  /**
   * The line from pickup to drop-off, drawn like Google Maps' directions:
   * - the road route (solid blue, white border) with its time and distance, when Google's
   *   directions answer — the Maps key must allow the Directions API;
   * - otherwise a light dashed curve between the two points: a direction, honestly not a route.
   * Asked once per trip.
   */
  private route(from: MapPoint, to: MapPoint): void {
    const g = (window as any).google.maps;
    const key = `${from.lat},${from.lng}>${to.lat},${to.lng}`;
    if (this.routeKey === key) return;
    this.routeKey = key;
    this.setPath(curve(from, to), 'estimate');
    try {
      new g.DirectionsService().route(
        { origin: from, destination: to, travelMode: g.TravelMode.DRIVING },
        (result: any, status: string) => this.zone.run(() => {
          const r = status === 'OK' ? result?.routes?.[0] : null;
          if (!r?.overview_path?.length || this.routeKey !== key) return;
          const path: MapPoint[] = r.overview_path.map((p: any) => ({ lat: p.lat(), lng: p.lng() }));
          this.setPath(path, 'route');
          const leg = r.legs?.[0];
          if (leg?.duration?.text && leg?.distance?.text) this.setBubble(path[Math.floor(path.length / 2)], `${leg.duration.text} · ${leg.distance.text}`);
        })
      );
    } catch {
      // Directions not available on this key: the dashed curve stays.
    }
  }

  private setPath(path: MapPoint[], kind: 'route' | 'estimate'): void {
    const g = (window as any).google.maps;
    if (this.drawFrame !== null) cancelAnimationFrame(this.drawFrame);
    this.drawFrame = null;
    this.casing?.setMap(null);
    this.line?.setMap(null);
    this.casing = null;
    // Drawn from the pickup to the drop-off once, when the page opens (the road route replacing
    // the first estimate keeps its full length, so it doesn't draw twice).
    const draw = !this.line && !reducedMotion();
    const start = draw ? [path[0]] : path;
    if (kind === 'route') {
      // Google's directions look: a blue line with a white border.
      this.casing = new g.Polyline({ map: this.map, path: start, strokeColor: '#ffffff', strokeOpacity: 1, strokeWeight: 10, zIndex: 1, clickable: false });
      this.line = new g.Polyline({ map: this.map, path: start, strokeColor: ROUTE_COLOR, strokeOpacity: 1, strokeWeight: 6, zIndex: 2, clickable: false });
    } else {
      // Dashes, like Google's "straight line" estimates: clearly not the road.
      this.line = new g.Polyline({
        map: this.map, path: start, strokeOpacity: 0, zIndex: 2, clickable: false,
        icons: [{ icon: { path: 'M 0,-1 0,1', strokeColor: ROUTE_COLOR, strokeOpacity: 0.85, strokeWeight: 4, scale: 3 }, offset: '0', repeat: '14px' }],
      });
    }
    if (draw && path.length > 1) this.drawLine(path);
  }

  /** Grows the line along its path (point by point, the last segment in part). */
  private drawLine(path: MapPoint[]): void {
    const lines = [this.casing, this.line].filter(Boolean);
    const t0 = performance.now();
    this.zone.runOutsideAngular(() => {
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / DRAW_MS);
        const reach = ease(t) * (path.length - 1);
        const whole = Math.floor(reach);
        const part = path.slice(0, whole + 1);
        const a = path[whole];
        const b = path[Math.min(whole + 1, path.length - 1)];
        const f = reach - whole;
        if (f > 0) part.push({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f });
        lines.forEach((l) => l.setPath(part));
        this.drawFrame = t < 1 ? requestAnimationFrame(step) : null;
      };
      this.drawFrame = requestAnimationFrame(step);
    });
  }

  /** A white label on the route with Google's time and distance ("13 min · 5.9 km"). */
  private setBubble(at: MapPoint, text: string): void {
    const g = (window as any).google.maps;
    this.bubble?.setMap(null);
    const width = Math.max(90, Math.round(text.length * 7.2) + 24);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="38" viewBox="0 0 ${width} 38">`
      + `<rect x="1" y="1" width="${width - 2}" height="28" rx="8" fill="#ffffff" stroke="#DADCE0"/>`
      + `<path d="M${width / 2 - 6} 29 L${width / 2} 36 L${width / 2 + 6} 29 Z" fill="#ffffff" stroke="#DADCE0"/>`
      + `<rect x="${width / 2 - 7}" y="27" width="14" height="3" fill="#ffffff"/>`
      + `<text x="${width / 2}" y="20" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-size="13" font-weight="700" fill="#141414">${escapeXml(text)}</text>`
      + `</svg>`;
    this.bubble = new g.Marker({
      position: at, map: this.map, zIndex: 5, clickable: false, optimized: false,
      icon: { url: svgUrl(svg), scaledSize: new g.Size(width, 38), anchor: new g.Point(width / 2, 36) },
    });
  }

  private draw(p: Record<PinKind, MapPoint | null>): void {
    const g = (window as any).google?.maps;
    if (!g || !this.map) return;

    // The line under the pins: the road route when available, else a curve.
    if (p.pickup && p.dropoff) {
      this.route(p.pickup, p.dropoff);
    } else if (this.line) {
      this.line.setMap(null);
      this.casing?.setMap(null);
      this.bubble?.setMap(null);
      this.line = this.casing = this.bubble = null;
      this.routeKey = '';
    }

    (['pickup', 'dropoff'] as const).forEach((k) => {
      const at = p[k];
      if (!at) {
        this.markers[k]?.setMap(null);
        this.markers[k] = null;
        return;
      }
      if (this.markers[k]) this.markers[k].setPosition(at);
      else {
        // The drop-off pin drops in once, while the route draws itself towards it.
        const drop = k === 'dropoff' && !this.dropped && !reducedMotion();
        this.markers[k] = new g.Marker({
          position: at, map: this.map, icon: this.icon(k), zIndex: 3, optimized: false,
          title: this.translate.instant(`d3.ride.trips.detail.map.${k}`),
          ...(drop ? { animation: g.Animation.DROP } : {}),
        });
        if (k === 'dropoff') this.dropped = true;
      }
    });
    this.drawDriver(p.driver);

    // Frame everything once; later refreshes only move the captain, so the admin's zoom stays.
    const all = [p.pickup, p.dropoff, p.driver].filter((x): x is MapPoint => !!x);
    if (!this.framed && all.length) {
      if (all.length === 1) {
        this.map.setCenter(all[0]);
        this.map.setZoom(15);
      } else {
        const bounds = new g.LatLngBounds();
        all.forEach((x) => bounds.extend(x));
        // Room at the top for the pins and the chips, at the bottom for the legend.
        this.map.fitBounds(bounds, { top: 70, bottom: 60, left: 50, right: 50 });
      }
      this.framed = true;
    }
  }
}

/**
 * A gentle arc from a to b (a quadratic curve bowed 18% of the distance to one side), so the
 * preview line reads as a trip, not a ruler line. Fine at city scale.
 */
function curve(a: MapPoint, b: MapPoint, steps = 40): MapPoint[] {
  const dLat = b.lat - a.lat;
  const dLng = b.lng - a.lng;
  const ctrl = { lat: (a.lat + b.lat) / 2 - dLng * 0.18, lng: (a.lng + b.lng) / 2 + dLat * 0.18 };
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const u = 1 - t;
    return {
      lat: u * u * a.lat + 2 * u * t * ctrl.lat + t * t * b.lat,
      lng: u * u * a.lng + 2 * u * t * ctrl.lng + t * t * b.lng,
    };
  });
}

/** The compass direction from a to b, in degrees (0 = north, clockwise). */
export function bearing(a: MapPoint, b: MapPoint): number {
  const rad = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lng - a.lng) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** Moved more than ~5 m (GPS noise while standing still doesn't turn the car). */
function moved(a: MapPoint, b: MapPoint): boolean {
  return Math.abs(a.lat - b.lat) > 0.00005 || Math.abs(a.lng - b.lng) > 0.00005;
}

function toPoint(p: { latitude: number; longitude: number } | null): MapPoint | null {
  return p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) ? { lat: p.latitude, lng: p.longitude } : null;
}
