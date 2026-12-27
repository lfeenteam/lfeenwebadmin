import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, ViewChild, effect, inject, input, output, signal } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { RideLiveBounds } from '../../interfaces/ride-live-drivers.model';

/**
 * TAS-3861: Google's LatLngBounds as the relay's north / south / east / west, or null when the map
 * has none yet or the view crosses the 180° line (the page then asks without bounds).
 */
export function viewBounds(b: any): RideLiveBounds | null {
  const ne = b?.getNorthEast?.();
  const sw = b?.getSouthWest?.();
  if (!ne || !sw) return null;
  const north = Math.min(90, ne.lat());
  const south = Math.max(-90, sw.lat());
  const east = ne.lng();
  const west = sw.lng();
  if (![north, south, east, west].every(Number.isFinite) || north < south || west > east) return null;
  return { north, south, east, west };
}

/** One captain on the map, already reduced to what the marker shows. */
export interface LiveMapPin {
  id: string;
  lat: number;
  lng: number;
  name: string;
  tone: LivePinTone;
  /** Degrees, 0 = north, clockwise; null = no direction (the car points north). */
  heading: number | null;
}

export type LivePinTone = 'online' | 'busy' | 'stale';

/** Plain colours for Google Maps' SVG markers (the palette's green-600, blue-600, ink-400). */
export const LIVE_PIN_COLORS: Record<LivePinTone, string> = { online: '#16A34A', busy: '#2563EB', stale: '#9CA3AF' };
const INK = '#141414';
const RIYADH = { lat: 24.7136, lng: 46.6753 };

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const svgUrl = (svg: string) => `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;

/**
 * The car seen from above (white body, dark windows, the same drawing as the trip map), turned to
 * its heading, on a soft disc in the status colour (dashed for a captain not heard from). Drawn in
 * a 52 × 52 box, scaled to fit a 44 px marker.
 */
function carSvg(cx: number, cy: number, tone: LivePinTone, heading: number | null, selected: boolean): string {
  const color = LIVE_PIN_COLORS[tone];
  return `<g>`
    + `<circle cx="${cx}" cy="${cy}" r="${selected ? 21 : 19}" fill="${color}" fill-opacity="${selected ? 0.32 : 0.2}"`
    + ` stroke="${selected ? INK : color}" stroke-width="${selected ? 2 : 1.2}"${tone === 'stale' ? ' stroke-dasharray="4 3"' : ''}/>`
    + `<g transform="translate(${cx} ${cy}) rotate(${Math.round(heading ?? 0)}) scale(0.74) translate(-26 -26)">`
    // Body and mirrors
    + `<path d="M19 9.5 Q26 6 33 9.5 Q36 11 36 16 L36 38 Q36 43.5 31 44.5 Q26 45.5 21 44.5 Q16 43.5 16 38 L16 16 Q16 11 19 9.5 Z" fill="#FFFFFF" stroke="#3A3A38" stroke-width="1.3"/>`
    + `<rect x="13.6" y="17" width="3" height="4.2" rx="1.4" fill="#FFFFFF" stroke="#3A3A38" stroke-width="1"/>`
    + `<rect x="35.4" y="17" width="3" height="4.2" rx="1.4" fill="#FFFFFF" stroke="#3A3A38" stroke-width="1"/>`
    // Windscreen, roof, rear window, side windows
    + `<path d="M19.2 17.5 Q26 14.5 32.8 17.5 L31.6 23.2 Q26 21.8 20.4 23.2 Z" fill="#1F2328"/>`
    + `<rect x="20.6" y="24.4" width="10.8" height="9.6" rx="2.2" fill="#F2F2F0" stroke="#D6D6D2" stroke-width="0.8"/>`
    + `<path d="M20.6 35.4 Q26 36.8 31.4 35.4 L32 39.6 Q26 41.4 20 39.6 Z" fill="#1F2328"/>`
    + `<path d="M18.4 24.2 L19.8 24.6 L19.8 33.8 L18.4 34.6 Z" fill="#1F2328"/>`
    + `<path d="M33.6 24.2 L32.2 24.6 L32.2 33.8 L33.6 34.6 Z" fill="#1F2328"/>`
    // Headlights
    + `<rect x="19" y="10.2" width="4" height="1.8" rx="0.9" fill="#F4C542"/><rect x="29" y="10.2" width="4" height="1.8" rx="0.9" fill="#F4C542"/>`
    + `</g></g>`;
}

/**
 * The marker: the car, and above it (when names show, or for the chosen captain) a label with the
 * name and a dot in the status colour, black for the chosen one. Anchored on the car's centre.
 */
export function pinIcon(pin: Pick<LiveMapPin, 'name' | 'tone' | 'heading'>, selected: boolean, withName: boolean): { svg: string; width: number; height: number; anchorX: number; anchorY: number } {
  const carBox = 46;
  const half = carBox / 2;
  if (!withName && !selected) {
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${carBox}" height="${carBox}" viewBox="0 0 ${carBox} ${carBox}">${carSvg(half, half, pin.tone, pin.heading, false)}</svg>`, width: carBox, height: carBox, anchorX: half, anchorY: half };
  }
  const name = pin.name.length > 24 ? `${pin.name.slice(0, 23)}…` : pin.name;
  const width = Math.max(carBox, Math.round(name.length * 7.4) + 38);
  const height = 32 + carBox;
  const bg = selected ? INK : '#FFFFFF';
  const fg = selected ? '#FFFFFF' : INK;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<defs><filter id="t" x="-20%" y="-40%" width="140%" height="180%"><feDropShadow dx="0" dy="1" stdDeviation="1.4" flood-color="#000" flood-opacity="0.2"/></filter></defs>`
    + `<rect x="2" y="2" width="${width - 4}" height="26" rx="13" fill="${bg}" filter="url(#t)"/>`
    + `<circle cx="15" cy="15" r="4" fill="${LIVE_PIN_COLORS[pin.tone]}" stroke="${selected ? '#FFFFFF' : 'none'}" stroke-width="1"/>`
    + `<text x="${(width + 22) / 2}" y="20" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-size="12" font-weight="800" fill="${fg}">${escapeXml(name)}</text>`
    + carSvg(width / 2, 32 + half, pin.tone, pin.heading, selected)
    + `</svg>`;
  return { svg, width, height, anchorX: width / 2, anchorY: 32 + half };
}

/** Google's own colours, only the clutter hidden (places, transit, road badges), as on the trip map. */
const MAP_STYLES = [
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
];

/**
 * TAS-3542: the working captains on Google Maps. One marker per captain with a location, moved in
 * place on each refresh (the admin's zoom stays). Framed again only when `frameKey` changes (a new
 * filter or zone). Clicking a captain emits `picked`. Without the map (loading or no key) a message
 * shows instead; the page still works.
 */
@Component({
  selector: 'app-ride-live-map-canvas',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  template: `
    <div #canvas class="rlc-canvas" role="region" [attr.aria-label]="'d3.ride.liveMap.map.aria' | translate"></div>
    @if (state() !== 'ready') {
      <div class="rlc-fallback">
        <i-tabler name="map-pin" class="rlc-icon" aria-hidden="true"></i-tabler>
        <span>{{ (state() === 'failed' ? 'd3.ride.liveMap.map.failed' : 'd3.ride.liveMap.map.loading') | translate }}</span>
      </div>
    }
  `,
  styles: [`
    :host { position: relative; display: block; width: 100%; height: 100%; }
    .rlc-canvas { position: absolute; inset: 0; }
    .rlc-fallback { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--d3-ink-600); background: var(--d3-ink-100); font-size: 13px; }
    .rlc-icon { display: inline-flex; width: 28px; height: 28px; color: var(--d3-ink-900); }
    .rlc-icon ::ng-deep svg { width: 100%; height: 100%; stroke-width: 1.75; }
  `],
})
export class RideLiveMapCanvasComponent implements AfterViewInit, OnDestroy {
  private loader = inject(GoogleMapsLoaderService);
  private zone = inject(NgZone);

  readonly pins = input<LiveMapPin[]>([]);
  readonly selectedId = input<string | null>(null);
  /** Names above every car (few captains), else only the chosen one's. */
  readonly showNames = input(true);
  /** A new value frames the map again (filter or zone changed). */
  readonly frameKey = input('');
  readonly picked = output<string>();
  /**
   * TAS-3861: the part of the map on screen, each time the map stops moving or zooming, once the
   * current answer has been framed (so the opening view never replaces the first frame). The page
   * asks for that part's captains; null (the whole world, across the 180° line) asks for all of them.
   */
  readonly viewChanged = output<RideLiveBounds | null>();

  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  /** The map's zoom: captains are grouped again at each zoom. */
  private readonly zoom = signal(11);

  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLDivElement>;
  private translate = inject(TranslateService);
  private map: any = null;
  /** Markers by key: a captain's id, or `group:<first id>` for a group of nearby captains. */
  private markers = new Map<string, { marker: any; iconKey: string; members: LiveMapPin[] }>();
  private framedKey: string | null = null;
  private focusedId: string | null = null;

  constructor() {
    effect(() => {
      const pins = this.pins();
      const selected = this.selectedId();
      const names = this.showNames();
      const key = this.frameKey();
      const zoom = this.zoom();
      if (this.map) this.draw(pins, selected, names, key, zoom);
    });
  }

  ngAfterViewInit(): void {
    this.loader
      .load()
      .then(() => this.zone.run(() => this.init()))
      .catch(() => this.zone.run(() => this.state.set('failed')));
  }

  ngOnDestroy(): void {
    this.markers.forEach((m) => m.marker.setMap(null));
    this.markers.clear();
    this.map = null;
  }

  private init(): void {
    const g = (window as any).google?.maps;
    if (!g || !this.canvas) {
      this.state.set('failed');
      return;
    }
    this.map = new g.Map(this.canvas.nativeElement, {
      center: RIYADH,
      zoom: 11,
      disableDefaultUI: true,
      zoomControl: true,
      clickableIcons: false,
      gestureHandling: 'cooperative',
      styles: MAP_STYLES,
    });
    // Grouping depends on the zoom: regroup once the zoom settles.
    this.map.addListener('idle', () => this.zone.run(() => {
      const z = this.map?.getZoom();
      if (typeof z === 'number' && z !== this.zoom()) this.zoom.set(z);
      if (this.framedKey !== null && this.framedKey === this.frameKey()) {
        this.viewChanged.emit(viewBounds(this.map?.getBounds?.()));
      }
    }));
    this.zoom.set(this.map.getZoom() ?? 11);
    this.state.set('ready');
    this.draw(this.pins(), this.selectedId(), this.showNames(), this.frameKey(), this.zoom());
  }

  private draw(pins: LiveMapPin[], selectedId: string | null, names: boolean, frameKey: string, zoom: number): void {
    const g = (window as any).google?.maps;
    if (!g || !this.map) return;

    // Captains closer than a label's width on screen share one round marker with their count.
    const groups = groupPins(pins, zoom, selectedId, names ? GROUP_RADIUS_NAMES : GROUP_RADIUS);
    const wanted = new Map(groups.map((grp) => [grp.members.length === 1 ? grp.members[0].id : `group:${grp.members[0].id}`, grp]));

    // Markers no longer wanted (captain gone, or now inside / outside a group) leave the map.
    this.markers.forEach((m, key) => {
      if (!wanted.has(key)) {
        m.marker.setMap(null);
        this.markers.delete(key);
      }
    });

    wanted.forEach((grp, key) => {
      const single = grp.members.length === 1 ? grp.members[0] : null;
      const selected = !!single && single.id === selectedId;
      const at = { lat: grp.lat, lng: grp.lng };
      const iconKey = single
        ? `${single.name}|${single.tone}|${Math.round(single.heading ?? 0)}|${selected}|${names}`
        : `group|${grp.members.length}|${groupTone(grp.members)}`;
      const zIndex = selected ? 1000 : single ? (single.tone === 'stale' ? 1 : 10) : 20;
      const opacity = single && single.tone === 'stale' && !selected ? 0.7 : 1;
      const existing = this.markers.get(key);
      if (existing) {
        existing.marker.setPosition(at);
        existing.marker.setZIndex(zIndex);
        existing.members = grp.members;
        if (existing.iconKey !== iconKey) {
          existing.marker.setIcon(single ? this.icon(single, selected, names) : this.groupIcon(grp.members));
          existing.marker.setOpacity(opacity);
          existing.marker.setTitle(single ? single.name : this.groupTitle(grp.members.length));
          existing.iconKey = iconKey;
        }
        return;
      }
      const marker = new g.Marker({
        position: at, map: this.map, zIndex, opacity, optimized: false,
        title: single ? single.name : this.groupTitle(grp.members.length),
        icon: single ? this.icon(single, selected, names) : this.groupIcon(grp.members),
      });
      const entry = { marker, iconKey, members: grp.members };
      marker.addListener('click', () => this.zone.run(() => {
        if (entry.members.length === 1) this.picked.emit(entry.members[0].id);
        else this.zoomInto(entry.members);
      }));
      this.markers.set(key, entry);
    });

    if (this.framedKey !== frameKey) this.frame(pins, frameKey);

    // A captain chosen from the list (or the map) comes into view; refreshes don't move the map.
    if (selectedId !== this.focusedId) {
      this.focusedId = selectedId;
      const p = pins.find((x) => x.id === selectedId);
      if (p) this.map.panTo({ lat: p.lat, lng: p.lng });
    }
  }

  /** Shows every captain; waits for the first answer that has one, so the map doesn't stay on Riyadh by mistake. */
  private frame(pins: LiveMapPin[], frameKey: string): void {
    const g = (window as any).google.maps;
    if (!pins.length) return;
    this.framedKey = frameKey;
    if (pins.length === 1) {
      this.map.setCenter({ lat: pins[0].lat, lng: pins[0].lng });
      this.map.setZoom(14);
      return;
    }
    const bounds = new g.LatLngBounds();
    pins.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    // Room at the top for the names and the legend.
    this.map.fitBounds(bounds, { top: 80, bottom: 40, left: 40, right: 40 });
  }

  private icon(p: LiveMapPin, selected: boolean, names: boolean): any {
    const g = (window as any).google.maps;
    const i = pinIcon(p, selected, names);
    return { url: svgUrl(i.svg), scaledSize: new g.Size(i.width, i.height), anchor: new g.Point(i.anchorX, i.anchorY) };
  }

  private groupIcon(members: LiveMapPin[]): any {
    const g = (window as any).google.maps;
    const i = groupIconSvg(members);
    return { url: svgUrl(i.svg), scaledSize: new g.Size(i.size, i.size), anchor: new g.Point(i.size / 2, i.size / 2) };
  }

  private groupTitle(n: number): string {
    return translatePlural(this.translate, 'd3.ride.liveMap.map.group', n);
  }

  /** A group's click: zoom until its captains separate (or as close as the map goes). */
  private zoomInto(members: LiveMapPin[]): void {
    const g = (window as any).google.maps;
    const bounds = new g.LatLngBounds();
    members.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();
    // Captains at (almost) the same point: step in instead of a fit that would zoom to the maximum.
    if (Math.abs(ne.lat() - sw.lat()) < 0.0005 && Math.abs(ne.lng() - sw.lng()) < 0.0005) {
      this.map.setCenter(bounds.getCenter());
      this.map.setZoom(Math.min((this.map.getZoom() ?? 11) + 3, 19));
      return;
    }
    this.map.fitBounds(bounds, { top: 90, bottom: 50, left: 60, right: 60 });
  }
}

// ── Grouping nearby captains ──────────────────────────────────────────────────

/** Screen distance (px) under which captains share one marker: wider while names show. */
const GROUP_RADIUS = 44;
const GROUP_RADIUS_NAMES = 110;

export interface PinGroup {
  members: LiveMapPin[];
  /** The group's centre (the members' average). */
  lat: number;
  lng: number;
}

/** A point's position in screen pixels at a zoom (Web Mercator, 256 px tiles). */
function toPixels(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = 256 * Math.pow(2, zoom);
  const s = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
}

/**
 * Groups captains closer than `radius` pixels at this zoom (each joins the first group whose first
 * captain is near enough). The chosen captain always stands alone, so it is never hidden in a group.
 */
export function groupPins(pins: LiveMapPin[], zoom: number, selectedId: string | null, radius: number): PinGroup[] {
  const groups: { head: { x: number; y: number }; members: LiveMapPin[] }[] = [];
  const alone: PinGroup[] = [];
  pins.forEach((p) => {
    if (p.id === selectedId) {
      alone.push({ members: [p], lat: p.lat, lng: p.lng });
      return;
    }
    const at = toPixels(p.lat, p.lng, zoom);
    const near = groups.find((grp) => Math.hypot(grp.head.x - at.x, grp.head.y - at.y) < radius);
    if (near) near.members.push(p);
    else groups.push({ head: at, members: [p] });
  });
  return [
    ...groups.map((grp) => ({
      members: grp.members,
      lat: grp.members.reduce((s, p) => s + p.lat, 0) / grp.members.length,
      lng: grp.members.reduce((s, p) => s + p.lng, 0) / grp.members.length,
    })),
    ...alone,
  ];
}

/** The group's colour: on a trip when most are, else online; grey when none is heard from. */
function groupTone(members: LiveMapPin[]): LivePinTone {
  const busy = members.filter((p) => p.tone === 'busy').length;
  const online = members.filter((p) => p.tone === 'online').length;
  if (!busy && !online) return 'stale';
  return busy > online ? 'busy' : 'online';
}

/**
 * A group: a dark disc with the number of captains, ringed in the colour most of them have, with a
 * soft halo. Bigger for bigger groups.
 */
export function groupIconSvg(members: LiveMapPin[]): { svg: string; size: number } {
  const n = members.length;
  const size = n < 10 ? 44 : n < 100 ? 50 : 58;
  const c = size / 2;
  const color = LIVE_PIN_COLORS[groupTone(members)];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
    + `<circle cx="${c}" cy="${c}" r="${c - 1}" fill="${color}" fill-opacity="0.22"/>`
    + `<circle cx="${c}" cy="${c}" r="${c - 7}" fill="${INK}" stroke="${color}" stroke-width="3"/>`
    + `<text x="${c}" y="${c + 4.5}" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-size="${n < 100 ? 13 : 12}" font-weight="800" fill="#FFFFFF">${n}</text>`
    + `</svg>`;
  return { svg, size };
}
