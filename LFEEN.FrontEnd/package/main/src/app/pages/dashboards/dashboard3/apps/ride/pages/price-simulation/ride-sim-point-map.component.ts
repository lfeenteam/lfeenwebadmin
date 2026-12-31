import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, ViewChild, effect, inject, input, output, signal } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RideLatLng } from '../../interfaces/ride-admin-screens.model';

/** TAS-3994: stop1… stop3 are the stops in trip order. */
export type RideSimPointKind = 'pickup' | 'dropoff' | 'stop1' | 'stop2' | 'stop3';

/** The trip map's colours (ride-trip-map): green pickup, red destination, Google's route blue. */
const PICKUP_COLOR = '#16A34A';
const DROPOFF_COLOR = '#DC2626';
const ROUTE_COLOR = '#1A73E8';
const RIYADH = { lat: 24.7136, lng: 46.6753 };

const svgUrl = (svg: string) => `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;

/** The pickup: a round green badge with a white dot. */
const PICKUP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">`
  + `<circle cx="20" cy="20" r="18" fill="${PICKUP_COLOR}" fill-opacity="0.18"/>`
  + `<circle cx="20" cy="20" r="11" fill="${PICKUP_COLOR}" stroke="#ffffff" stroke-width="3"/>`
  + `<circle cx="20" cy="20" r="3.5" fill="#ffffff"/></svg>`;

/** The drop-off: a red map pin, its tip on the point. */
const DROPOFF_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="48" viewBox="0 0 34 48">`
  + `<path d="M17 45.5S3 30.6 3 17.5a14 14 0 1 1 28 0C31 30.6 17 45.5 17 45.5z" fill="${DROPOFF_COLOR}" stroke="#A51C1C" stroke-width="1.5"/>`
  + `<circle cx="17" cy="17.5" r="5.5" fill="#6E1212"/></svg>`;

/** TAS-3994: a stop: a black badge with its number (the admin's ink; green / red stay pickup / drop-off). */
const stopSvg = (n: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30">`
  + `<circle cx="15" cy="15" r="12.5" fill="#111111" stroke="#ffffff" stroke-width="3"/>`
  + `<text x="15" y="19.5" text-anchor="middle" font-family="Arial, sans-serif" font-size="13" font-weight="700" fill="#ffffff">${n}</text></svg>`;

/** Google's colours, only the clutter hidden (the trip map's own style). */
const MAP_STYLES = [
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
];

/** 6 decimals ≈ 10 cm: plenty for a pickup point. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * TAS-3728 (A-019): picking the simulated trip's two points on Google Maps. A click sets the point being
 * picked (`picking`), a marker can be dragged; both answer `picked`. A dashed line joins the points (the
 * road distance is the API's, shown in `label`). Without the map (no key, offline) the page still works:
 * the coordinates are typed in the form.
 */
@Component({
  selector: 'app-ride-sim-point-map',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  template: `
    <div class="rsm">
      <div #canvas class="rsm-canvas" role="application" [attr.aria-label]="'d3.ride.screens.sim.map.aria' | translate"></div>
      @if (state() !== 'ready') {
        <div class="rsm-fallback">
          <i-tabler name="map-pin" class="rsm-icon" aria-hidden="true"></i-tabler>
          <span>{{ (state() === 'failed' ? 'd3.ride.screens.sim.map.failed' : 'd3.ride.screens.sim.map.loading') | translate }}</span>
        </div>
      }
      @if (label()) { <span class="rsm-chip">{{ label() }}</span> }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .rsm { position: relative; height: 300px; overflow: hidden; background: var(--d3-ink-100); }
    .rsm-canvas { position: absolute; inset: 0; }
    .rsm-fallback { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 16px; color: var(--d3-ink-600); font-size: 13px; text-align: center; }
    .rsm-icon { display: inline-flex; width: 28px; height: 28px; color: var(--d3-ink-900); }
    .rsm-icon ::ng-deep svg { width: 100%; height: 100%; stroke-width: 1.75; }
    .rsm-chip { position: absolute; top: 12px; inset-inline-start: 12px; padding: 4px 10px; border: 1px solid var(--d3-ink-200); border-radius: 999px; background: var(--d3-ink-0); color: var(--d3-ink-900); font-size: 12px; font-weight: 800; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
  `],
})
export class RideSimPointMapComponent implements AfterViewInit, OnDestroy {
  private loader = inject(GoogleMapsLoaderService);
  private translate = inject(TranslateService);
  private zone = inject(NgZone);

  readonly pickup = input<RideLatLng | null>(null);
  readonly dropoff = input<RideLatLng | null>(null);
  /** TAS-3994: the stops in trip order; null = a row not (validly) filled yet, drawn nowhere. */
  readonly stops = input<(RideLatLng | null)[]>([]);
  /** The point a click sets. */
  readonly picking = input<RideSimPointKind>('pickup');
  /** «14.4 كم · 15 د», once priced. */
  readonly label = input<string>('');
  readonly picked = output<{ kind: RideSimPointKind; point: RideLatLng }>();

  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');

  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLDivElement>;
  private map: any = null;
  private markers: Partial<Record<RideSimPointKind, any>> = {};
  private line: any = null;
  private listener: any = null;

  constructor() {
    effect(() => {
      const p = this.pointsNow();
      if (this.map) this.draw(p);
    });
  }

  private pointsNow(): Partial<Record<RideSimPointKind, RideLatLng | null>> {
    const p: Partial<Record<RideSimPointKind, RideLatLng | null>> = { pickup: this.pickup(), dropoff: this.dropoff() };
    this.stops().slice(0, 3).forEach((s, i) => (p[`stop${i + 1}` as RideSimPointKind] = s));
    return p;
  }

  ngAfterViewInit(): void {
    this.loader
      .load()
      .then(() => this.zone.run(() => this.init()))
      .catch(() => this.zone.run(() => this.state.set('failed')));
  }

  ngOnDestroy(): void {
    Object.values(this.markers).forEach((m) => m?.setMap(null));
    this.line?.setMap(null);
    this.listener?.remove?.();
  }

  private init(): void {
    const g = (window as any).google?.maps;
    if (!g) {
      this.state.set('failed');
      return;
    }
    this.map = new g.Map(this.canvas.nativeElement, {
      center: this.pickup() ?? RIYADH,
      zoom: 12,
      disableDefaultUI: true,
      zoomControl: true,
      clickableIcons: false,
      gestureHandling: 'greedy',
      draggableCursor: 'crosshair',
      styles: MAP_STYLES,
    });
    this.listener = this.map.addListener('click', (e: any) => this.zone.run(() => this.emit(this.picking(), e.latLng)));
    this.state.set('ready');
    this.draw(this.pointsNow());
  }

  private emit(kind: RideSimPointKind, latLng: any): void {
    if (!latLng) return;
    this.picked.emit({ kind, point: { lat: round6(latLng.lat()), lng: round6(latLng.lng()) } });
  }

  private draw(p: Partial<Record<RideSimPointKind, RideLatLng | null>>): void {
    const g = (window as any).google?.maps;
    if (!g || !this.map) return;

    (['pickup', 'stop1', 'stop2', 'stop3', 'dropoff'] as const).forEach((k) => {
      const at = p[k];
      if (!at) {
        this.markers[k]?.setMap(null);
        delete this.markers[k];
        return;
      }
      if (this.markers[k]) {
        this.markers[k].setPosition(at);
        return;
      }
      const n = k.startsWith('stop') ? Number(k.slice(4)) : 0;
      const icon = k === 'pickup'
        ? { url: svgUrl(PICKUP_SVG), scaledSize: new g.Size(40, 40), anchor: new g.Point(20, 20) }
        : n
          ? { url: svgUrl(stopSvg(n)), scaledSize: new g.Size(30, 30), anchor: new g.Point(15, 15) }
          : { url: svgUrl(DROPOFF_SVG), scaledSize: new g.Size(26, 37), anchor: new g.Point(13, 35) };
      const marker = new g.Marker({
        position: at, map: this.map, icon, draggable: true, zIndex: n ? 4 : 3, optimized: false,
        title: n ? this.translate.instant('d3.ride.screens.sim.stops.short', { n }) : this.translate.instant(`d3.ride.screens.sim.${k}`),
      });
      marker.addListener('dragend', (e: any) => this.zone.run(() => this.emit(k, e.latLng)));
      this.markers[k] = marker;
    });

    // The trip's order: pickup, the filled stops, the drop-off.
    const path = [p.pickup, p.stop1, p.stop2, p.stop3, p.dropoff].filter((x): x is RideLatLng => !!x);

    this.line?.setMap(null);
    this.line = null;
    if (p.pickup && p.dropoff) {
      // Dashes: a direction, honestly not the road (the API measures the road).
      this.line = new g.Polyline({
        map: this.map, path, strokeOpacity: 0, zIndex: 2, clickable: false,
        icons: [{ icon: { path: 'M 0,-1 0,1', strokeColor: ROUTE_COLOR, strokeOpacity: 0.85, strokeWeight: 4, scale: 3 }, offset: '0', repeat: '14px' }],
      });
    }

    // Reframe only when a point is out of view (typed, or the sample): a click is always in view, so
    // the admin's zoom stays while picking.
    if (p.pickup && p.dropoff) {
      if (path.some((x) => !this.inView(x))) {
        const bounds = new g.LatLngBounds();
        path.forEach((x) => bounds.extend(x));
        this.map.fitBounds(bounds, { top: 60, bottom: 40, left: 40, right: 40 });
      }
    } else {
      const one = p.pickup ?? p.dropoff;
      if (one && !this.inView(one)) this.map.setCenter(one);
    }
  }

  /** Before the map's first render it has no bounds yet: then nothing counts as in view. */
  private inView(at: RideLatLng): boolean {
    return !!this.map.getBounds?.()?.contains(at);
  }
}
