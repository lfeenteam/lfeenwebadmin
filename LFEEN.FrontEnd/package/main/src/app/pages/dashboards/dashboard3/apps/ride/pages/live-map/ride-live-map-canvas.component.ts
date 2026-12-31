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
  /** Degrees, 0 = north, clockwise; null = no direction (the car keeps its last direction). */
  heading: number | null;
}

export type LivePinTone = 'online' | 'busy' | 'stale';

/** A point on the map (the chosen captain's drop-off). */
export interface LiveMapPoint {
  lat: number;
  lng: number;
}

/** Plain colours for what Google draws itself (the drop-off line): the palette's blue-600 and ink. */
const TRIP_BLUE = '#2563EB';
const INK = '#141414';
const RIYADH = { lat: 24.7136, lng: 46.6753 };
/** How long a car takes to drive to its new position after a refresh. */
const GLIDE_MS = 1400;
/** Farther than this on screen (px), the car jumps instead of driving (a long gap or a GPS jump). */
const GLIDE_MAX_PX = 480;

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/** The car seen from above, pointing north in a 52 × 52 box; the body takes the status colour (currentColor). */
const CAR_SVG = `<svg viewBox="0 0 52 52" width="100%" height="100%" aria-hidden="true">`
  + `<path d="M19 7.5Q26 4 33 7.5Q36.5 9.2 36.5 14.5L36.5 39Q36.5 45 31 46Q26 47 21 46Q15.5 45 15.5 39L15.5 14.5Q15.5 9.2 19 7.5Z" fill="currentColor" stroke="rgba(0,0,0,.35)" stroke-width="1"/>`
  + `<rect x="13" y="16" width="3" height="4.4" rx="1.4" fill="currentColor" stroke="rgba(0,0,0,.35)" stroke-width=".8"/>`
  + `<rect x="36" y="16" width="3" height="4.4" rx="1.4" fill="currentColor" stroke="rgba(0,0,0,.35)" stroke-width=".8"/>`
  + `<path d="M19 16.5Q26 13.3 33 16.5L31.8 22.6Q26 21.1 20.2 22.6Z" fill="#1B1D21"/>`
  + `<rect x="20.4" y="23.8" width="11.2" height="10.4" rx="2.4" fill="#FFFFFF" fill-opacity=".22"/>`
  + `<path d="M20.4 35.4Q26 36.9 31.6 35.4L32.2 40Q26 41.9 19.8 40Z" fill="#1B1D21"/>`
  + `<path d="M18 23.6L19.5 24L19.5 34L18 34.8Z" fill="#1B1D21"/><path d="M34 23.6L32.5 24L32.5 34L34 34.8Z" fill="#1B1D21"/>`
  + `<rect x="18.6" y="8.4" width="4.2" height="1.8" rx=".9" fill="#FFFFFF"/><rect x="29.2" y="8.4" width="4.2" height="1.8" rx=".9" fill="#FFFFFF"/>`
  + `</svg>`;

/**
 * A captain's marker as HTML, anchored (0 × 0) on the car's centre: the car turned to `angle`, and
 * above it (when names show, or for the chosen captain) a label with the name and a status dot.
 */
export function carMarkerHtml(pin: Pick<LiveMapPin, 'name' | 'tone'>, selected: boolean, withName: boolean, angle: number): string {
  const name = pin.name.length > 24 ? `${pin.name.slice(0, 23)}…` : pin.name;
  const label = withName || selected
    ? `<span class="rlc-label"><i class="rlc-dot"></i><span>${escapeXml(name)}</span></span>`
    : '';
  return `<div class="rlc-pin is-${pin.tone}${selected ? ' is-selected' : ''}">`
    + label
    + `<span class="rlc-car" style="transform: rotate(${Math.round(angle)}deg)">${CAR_SVG}</span>`
    + `</div>`;
}

/** A group of nearby captains: a white disc with their count, ringed in the colour most of them have. */
export function groupMarkerHtml(members: LiveMapPin[]): { html: string; size: number } {
  const n = members.length;
  const size = n < 10 ? 32 : n < 100 ? 38 : 46;
  const half = size / 2;
  return {
    html: `<div class="rlc-group is-${groupTone(members)}" style="width:${size}px;height:${size}px;margin:-${half}px 0 0 -${half}px">${n}</div>`,
    size,
  };
}

/**
 * Google's map in greys, so the only colours on it are the captains' statuses. Places, transit and
 * road badges hidden; parks and water kept as soft greys for orientation. Shared with the demand map (TAS-4211).
 */
export const MAP_STYLES = [
  { elementType: 'geometry', stylers: [{ color: '#F3F3F2' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7C7C7A' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#F7F7F6' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.neighborhood', elementType: 'labels.text.fill', stylers: [{ color: '#A3A3A0' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#E7E8E5' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#8E8E8B' }] },
  { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: '#E4E4E1' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#D2D2CE' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#DADCDD' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#A0A0A0' }] },
];

/** One marker on the map: a captain, or a group of nearby captains. */
interface Mark {
  el: HTMLDivElement;
  iconKey: string;
  members: LiveMapPin[];
  /** The status shown last, to mark a change (ripple). */
  tone: LivePinTone | null;
  /** Where the marker is drawn now, and the drive it is on (from → to, started at t0). */
  cur: LiveMapPoint;
  from: LiveMapPoint;
  to: LiveMapPoint;
  t0: number;
  moving: boolean;
  /** The car's turn so far, in degrees, kept continuous so 350° → 10° turns 20°, not 340°. */
  angle: number;
}

/** Google's OverlayView exists only once the SDK loads, so the layer is made then. */
function createLayer(g: any, place: (proj: any) => void): any {
  return new (class extends g.OverlayView {
    readonly root = document.createElement('div');
    onAdd(): void {
      this.root.className = 'rlc-layer';
      (this as any).getPanes().overlayMouseTarget.appendChild(this.root);
    }
    draw(): void {
      const proj = (this as any).getProjection();
      if (proj) place(proj);
    }
    onRemove(): void {
      this.root.remove();
    }
  })();
}

/**
 * TAS-3542: the working captains on Google Maps (in greys). One marker per captain with a location.
 * On each refresh the car drives to its new position and turns to its heading (a jump when the gap
 * is too long, or with reduced motion); a status change sends one ripple in the new colour. The
 * admin's zoom stays. Framed again only when `frameKey` changes (a new filter or zone). Clicking a
 * captain emits `picked`. The chosen captain on a trip shows a line to `route` (the drop-off).
 * Without the map (loading or no key) a message shows instead; the page still works.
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

    /* Markers live inside Google's panes (still inside this host), hence ::ng-deep. */
    :host ::ng-deep .rlc-layer { position: absolute; left: 0; top: 0; }
    :host ::ng-deep .rlc-mark { position: absolute; left: 0; top: 0; width: 0; height: 0; animation: rlc-in 220ms ease-out; }
    :host ::ng-deep .rlc-mark:hover { z-index: 2000 !important; }
    :host ::ng-deep .rlc-pin { position: relative; width: 0; height: 0; cursor: pointer; font-family: inherit; }
    :host ::ng-deep .rlc-pin.is-online { color: var(--d3-green-600, #16A34A); }
    :host ::ng-deep .rlc-pin.is-busy { color: var(--d3-blue-600, #2563EB); }
    :host ::ng-deep .rlc-pin.is-stale { color: #A3A3A0; }
    :host ::ng-deep .rlc-car {
      position: absolute; left: -16px; top: -16px; width: 32px; height: 32px; display: block;
      filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, .35));
      transition: transform 900ms cubic-bezier(.3, .7, .3, 1), scale 200ms ease;
    }
    :host ::ng-deep .rlc-pin.is-stale .rlc-car { opacity: .7; }
    :host ::ng-deep .rlc-pin:hover .rlc-car { scale: 1.12; }
    :host ::ng-deep .rlc-pin.is-selected .rlc-car { scale: 1.25; }
    :host ::ng-deep .rlc-pin.is-selected::before {
      content: ''; position: absolute; left: -24px; top: -24px; width: 48px; height: 48px; border-radius: 50%;
      border: 2px solid ${INK}; background: rgba(255, 255, 255, .55);
    }
    :host ::ng-deep .rlc-label {
      position: absolute; bottom: 20px; left: 0; transform: translateX(-50%);
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
      background: #FFFFFF; color: ${INK}; box-shadow: 0 1px 4px rgba(0, 0, 0, .18);
      font-size: 12px; font-weight: 700; line-height: 1.4; white-space: nowrap;
    }
    :host ::ng-deep .rlc-pin.is-selected .rlc-label { bottom: 28px; background: ${INK}; color: #FFFFFF; }
    :host ::ng-deep .rlc-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: none; }
    :host ::ng-deep .rlc-pin.is-stale .rlc-dot { background: transparent; border: 1.5px dashed #8E8E8B; box-sizing: border-box; }
    :host ::ng-deep .rlc-ripple {
      position: absolute; left: -16px; top: -16px; width: 32px; height: 32px; border-radius: 50%; box-sizing: border-box;
      border: 2.5px solid currentColor; pointer-events: none; animation: rlc-ripple 1.1s ease-out forwards;
    }
    :host ::ng-deep .rlc-group {
      display: grid; place-items: center; border-radius: 50%; box-sizing: border-box; cursor: pointer;
      background: #FFFFFF; color: ${INK}; border: 2px solid #A3A3A0; box-shadow: 0 1px 4px rgba(0, 0, 0, .2);
      font-size: 12px; font-weight: 800; font-variant-numeric: tabular-nums; transition: scale 160ms ease;
    }
    :host ::ng-deep .rlc-group:hover { scale: 1.08; }
    :host ::ng-deep .rlc-group.is-online { border-color: var(--d3-green-600, #16A34A); }
    :host ::ng-deep .rlc-group.is-busy { border-color: var(--d3-blue-600, #2563EB); }
    :host ::ng-deep .rlc-dest { position: absolute; left: -9px; top: -9px; width: 18px; height: 18px; border-radius: 5px; background: ${INK}; box-shadow: 0 1px 3px rgba(0, 0, 0, .3); pointer-events: none; }
    :host ::ng-deep .rlc-dest::after { content: ''; position: absolute; inset: 6px; border-radius: 2px; background: #FFFFFF; }
    @keyframes rlc-in { from { opacity: 0; } }
    @keyframes rlc-ripple { from { transform: scale(.7); opacity: .9; } to { transform: scale(3.2); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) {
      :host ::ng-deep .rlc-mark { animation: none; }
      :host ::ng-deep .rlc-car, :host ::ng-deep .rlc-group { transition: none; }
      :host ::ng-deep .rlc-ripple { display: none; }
    }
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
  /** The chosen captain's drop-off, while they are on a trip: a dashed line from their car to it. */
  readonly route = input<LiveMapPoint | null>(null);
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
  private layer: any = null;
  /** Markers by key: a captain's id, or `group:<first id>` for a group of nearby captains. */
  private marks = new Map<string, Mark>();
  private framedKey: string | null = null;
  private focusedId: string | null = null;
  private frameId: number | null = null;
  private routeLine: any = null;
  private destEl: HTMLDivElement | null = null;
  private readonly reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    effect(() => {
      const pins = this.pins();
      const selected = this.selectedId();
      const names = this.showNames();
      const key = this.frameKey();
      const zoom = this.zoom();
      this.route();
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
    if (this.frameId !== null) cancelAnimationFrame(this.frameId);
    this.marks.forEach((m) => m.el.remove());
    this.marks.clear();
    this.routeLine?.setMap(null);
    this.layer?.setMap(null);
    this.layer = null;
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
    this.layer = createLayer(g, (proj) => this.place(proj));
    this.layer.setMap(this.map);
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
    if (!g || !this.map || !this.layer) return;

    // Captains closer than a label's width on screen share one round marker with their count.
    const groups = groupPins(pins, zoom, selectedId, names ? GROUP_RADIUS_NAMES : GROUP_RADIUS);
    const wanted = new Map(groups.map((grp) => [grp.members.length === 1 ? grp.members[0].id : `group:${grp.members[0].id}`, grp]));

    // Markers no longer wanted (captain gone, or now inside / outside a group) leave the map.
    this.marks.forEach((m, key) => {
      if (!wanted.has(key)) {
        m.el.remove();
        this.marks.delete(key);
      }
    });

    const proj = this.layer.getProjection?.();
    wanted.forEach((grp, key) => {
      const single = grp.members.length === 1 ? grp.members[0] : null;
      const selected = !!single && single.id === selectedId;
      const at = { lat: grp.lat, lng: grp.lng };
      const iconKey = single ? `${single.name}|${single.tone}|${selected}|${names}` : `group|${grp.members.length}|${groupTone(grp.members)}`;
      const zIndex = selected ? 1000 : single ? (single.tone === 'stale' ? 1 : 10) : 20;
      let mark = this.marks.get(key);
      if (!mark) {
        const el = document.createElement('div');
        el.className = 'rlc-mark';
        mark = { el, iconKey: '', members: grp.members, tone: null, cur: at, from: at, to: at, t0: 0, moving: false, angle: single?.heading ?? 0 };
        const entry = mark;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.zone.run(() => {
            if (entry.members.length === 1) this.picked.emit(entry.members[0].id);
            else this.zoomInto(entry.members);
          });
        });
        g.OverlayView.preventMapHitsAndGesturesFrom?.(el);
        this.layer.root.appendChild(el);
        this.marks.set(key, mark);
      } else {
        this.driveTo(mark, at, proj);
      }
      mark.members = grp.members;
      mark.el.style.zIndex = String(zIndex);
      mark.el.title = single ? single.name : this.groupTitle(grp.members.length);
      if (single && single.heading !== null) this.turnTo(mark, single.heading);
      if (mark.iconKey !== iconKey) {
        mark.el.innerHTML = single ? carMarkerHtml(single, selected, names, mark.angle) : groupMarkerHtml(grp.members).html;
        mark.iconKey = iconKey;
      }
      // A captain whose status changed since the last answer: one ripple in the new colour.
      if (single) {
        if (mark.tone && mark.tone !== single.tone && !this.reduceMotion) this.ripple(mark);
        mark.tone = single.tone;
      }
    });
    this.drawRoute(g, selectedId);
    if (proj) this.place(proj);

    if (this.framedKey !== frameKey) this.frame(pins, frameKey);

    // A captain chosen from the list (or the map) comes into view; refreshes don't move the map.
    if (selectedId !== this.focusedId) {
      this.focusedId = selectedId;
      const p = pins.find((x) => x.id === selectedId);
      if (p) this.map.panTo({ lat: p.lat, lng: p.lng });
    }
  }

  private ripple(mark: Mark): void {
    const pin = mark.el.querySelector('.rlc-pin');
    if (!pin) return;
    const r = document.createElement('span');
    r.className = 'rlc-ripple';
    pin.appendChild(r);
    r.addEventListener('animationend', () => r.remove());
  }

  /** The chosen captain's line to their drop-off (Google draws it), and a small square on the drop-off. */
  private drawRoute(g: any, selectedId: string | null): void {
    const dest = this.route();
    const mark = selectedId ? this.marks.get(selectedId) : undefined;
    if (!dest || !mark) {
      this.routeLine?.setMap(null);
      this.routeLine = null;
      this.destEl?.remove();
      this.destEl = null;
      return;
    }
    if (!this.routeLine) {
      this.routeLine = new g.Polyline({
        map: this.map, clickable: false, strokeOpacity: 0, zIndex: 5,
        icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: TRIP_BLUE, strokeWeight: 3, scale: 3 }, offset: '0', repeat: '14px' }],
      });
    }
    if (!this.destEl) {
      this.destEl = document.createElement('div');
      this.destEl.className = 'rlc-mark';
      this.destEl.innerHTML = '<span class="rlc-dest"></span>';
      this.destEl.style.zIndex = '900';
      this.layer.root.appendChild(this.destEl);
    }
    this.routeLine.setPath([mark.cur, dest]);
  }

  /** Starts the car's drive to its new position, or jumps there when the gap is too long to drive. */
  private driveTo(mark: Mark, to: LiveMapPoint, proj: any): void {
    if (to.lat === mark.to.lat && to.lng === mark.to.lng) return;
    const g = (window as any).google.maps;
    let far = true;
    if (proj && !this.reduceMotion) {
      const a = proj.fromLatLngToDivPixel(new g.LatLng(mark.cur.lat, mark.cur.lng));
      const b = proj.fromLatLngToDivPixel(new g.LatLng(to.lat, to.lng));
      far = !a || !b || Math.hypot(a.x - b.x, a.y - b.y) > GLIDE_MAX_PX;
    }
    if (far) {
      mark.cur = mark.from = mark.to = to;
      mark.moving = false;
      return;
    }
    mark.from = { ...mark.cur };
    mark.to = to;
    mark.t0 = performance.now();
    mark.moving = true;
    this.animate();
  }

  /** Turns the car the short way round to `heading`; CSS eases the turn. */
  private turnTo(mark: Mark, heading: number): void {
    const delta = ((((heading - mark.angle) % 360) + 540) % 360) - 180;
    if (Math.abs(delta) < 1) return;
    mark.angle += delta;
    const car = mark.el.querySelector<HTMLElement>('.rlc-car');
    if (car) car.style.transform = `rotate(${Math.round(mark.angle)}deg)`;
  }

  /** One animation loop for every driving car, outside Angular (it only moves DOM). */
  private animate(): void {
    if (this.frameId !== null) return;
    this.zone.runOutsideAngular(() => {
      const step = (now: number) => {
        let moving = false;
        this.marks.forEach((m) => {
          if (!m.moving) return;
          const t = Math.min(1, (now - m.t0) / GLIDE_MS);
          const e = ease(t);
          m.cur = { lat: m.from.lat + (m.to.lat - m.from.lat) * e, lng: m.from.lng + (m.to.lng - m.from.lng) * e };
          if (t >= 1) m.moving = false;
          else moving = true;
        });
        const proj = this.layer?.getProjection?.();
        if (proj) this.place(proj);
        const sel = this.focusedId ? this.marks.get(this.focusedId) : undefined;
        const dest = this.route();
        if (sel && this.routeLine && dest) this.routeLine.setPath([sel.cur, dest]);
        this.frameId = moving ? requestAnimationFrame(step) : null;
      };
      this.frameId = requestAnimationFrame(step);
    });
  }

  /** Puts every marker (and the drop-off square) at its current position on screen. */
  private place(proj: any): void {
    const g = (window as any).google?.maps;
    if (!g) return;
    const at = (el: HTMLElement, p: LiveMapPoint) => {
      const px = proj.fromLatLngToDivPixel(new g.LatLng(p.lat, p.lng));
      if (px) el.style.transform = `translate(${px.x.toFixed(1)}px, ${px.y.toFixed(1)}px)`;
    };
    this.marks.forEach((m) => at(m.el, m.cur));
    const dest = this.route();
    if (this.destEl && dest) at(this.destEl, dest);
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
    this.map.fitBounds(bounds, { top: 60, bottom: 40, left: 40, right: 40 });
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
const GROUP_RADIUS = 36;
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
