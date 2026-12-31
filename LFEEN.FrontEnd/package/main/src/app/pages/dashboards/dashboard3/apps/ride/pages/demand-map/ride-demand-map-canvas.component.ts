import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, ViewChild, effect, inject, input, output, signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RIDE_DEMAND_CELL_METERS, RideDemandCell, RideDemandLevel } from '../../interfaces/ride-demand-map.model';
import { demandCellBounds, demandCellKey } from '../../utils/ride-demand-map-normalize';
import { MAP_STYLES } from '../live-map/ride-live-map-canvas.component';

const RIYADH = { lat: 24.7136, lng: 46.6753 };
const INK = '#141414';
/** Colour for meaning only (the panel's palette): red = high, amber = medium, grey = normal / unavailable. */
export const DEMAND_COLORS: Record<RideDemandLevel | 'none', string> = {
  high: '#D64534',
  medium: '#E3A43A',
  normal: '#A3A3A0',
  none: '#8E8E8B',
};
/** Framing never zooms closer than this (one square would otherwise fill the screen). */
const FRAME_MAX_ZOOM = 15;

/**
 * TAS-4211: the demand squares on Google Maps (in the operations map's greys). Each square is drawn
 * at its real size on the ground (cellSizeMeters a side around its centre), so it grows and shrinks
 * with the zoom like the streets under it; neighbours touch and read as one area. Framed again only
 * when `frameKey` changes (a new filter); refreshes keep the admin's view. Clicking a square emits
 * `picked` (its key); the chosen one is outlined and brought into view. Without the map (loading or
 * no key) a message shows instead and the table under it still works.
 */
@Component({
  selector: 'app-ride-demand-map-canvas',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  template: `
    <div #canvas class="rdc-canvas" role="region" [attr.aria-label]="'d3.ride.demandMap.map.aria' | translate"></div>
    @if (state() !== 'ready') {
      <div class="rdc-fallback">
        <i-tabler name="map-2" class="rdc-icon" aria-hidden="true"></i-tabler>
        <span>{{ (state() === 'failed' ? 'd3.ride.demandMap.map.failed' : 'd3.ride.demandMap.map.loading') | translate }}</span>
      </div>
    }
  `,
  styles: [`
    :host { position: relative; display: block; width: 100%; height: 100%; }
    .rdc-canvas { position: absolute; inset: 0; }
    .rdc-fallback { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--d3-ink-600); background: var(--d3-ink-100); font-size: 13px; }
    .rdc-icon { display: inline-flex; width: 28px; height: 28px; color: var(--d3-ink-900); }
    .rdc-icon ::ng-deep svg { width: 100%; height: 100%; stroke-width: 1.75; }
  `],
})
export class RideDemandMapCanvasComponent implements AfterViewInit, OnDestroy {
  private loader = inject(GoogleMapsLoaderService);
  private zone = inject(NgZone);

  /** The squares to draw (the page decides which). */
  readonly cells = input<RideDemandCell[]>([]);
  readonly cellSize = input(RIDE_DEMAND_CELL_METERS);
  readonly selectedKey = input<string | null>(null);
  /** A new value frames the map again (zone, category or window changed). */
  readonly frameKey = input('');
  readonly picked = output<string>();

  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');

  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLDivElement>;
  private map: any = null;
  /** Google rectangles by square key, kept across refreshes (only their style changes). */
  private rects = new Map<string, { rect: any; style: string }>();
  private framedKey: string | null = null;
  private focusedKey: string | null = null;

  constructor() {
    effect(() => {
      const cells = this.cells();
      const size = this.cellSize();
      const selected = this.selectedKey();
      const key = this.frameKey();
      if (this.map) this.draw(cells, size, selected, key);
    });
  }

  ngAfterViewInit(): void {
    this.loader
      .load()
      .then(() => this.zone.run(() => this.init()))
      .catch(() => this.zone.run(() => this.state.set('failed')));
  }

  ngOnDestroy(): void {
    this.rects.forEach(({ rect }) => rect.setMap(null));
    this.rects.clear();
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
    this.state.set('ready');
    this.draw(this.cells(), this.cellSize(), this.selectedKey(), this.frameKey());
  }

  private draw(cells: RideDemandCell[], size: number, selectedKey: string | null, frameKey: string): void {
    const g = (window as any).google?.maps;
    if (!g || !this.map) return;

    const wanted = new Map(cells.map((c) => [demandCellKey(c), c]));
    this.rects.forEach((r, key) => {
      if (!wanted.has(key)) {
        r.rect.setMap(null);
        this.rects.delete(key);
      }
    });

    wanted.forEach((c, key) => {
      const selected = key === selectedKey;
      const color = DEMAND_COLORS[c.level ?? 'none'];
      const style = `${color}|${selected}|${size}`;
      let entry = this.rects.get(key);
      if (!entry) {
        const rect = new g.Rectangle({ map: this.map, bounds: demandCellBounds(c, size), clickable: true });
        rect.addListener('click', () => this.zone.run(() => this.picked.emit(key)));
        entry = { rect, style: '' };
        this.rects.set(key, entry);
      }
      if (entry.style !== style) {
        entry.rect.setOptions({
          bounds: demandCellBounds(c, size),
          fillColor: color,
          fillOpacity: c.level === 'normal' || !c.level ? 0.3 : selected ? 0.65 : 0.45,
          strokeColor: selected ? INK : color,
          strokeOpacity: selected ? 1 : 0.6,
          strokeWeight: selected ? 2.5 : 0.5,
          zIndex: selected ? 100 : c.level === 'high' ? 3 : c.level === 'medium' ? 2 : 1,
        });
        entry.style = style;
      }
    });

    if (this.framedKey !== frameKey) this.frame(cells, size, frameKey);

    // A square chosen from the table comes into view; refreshes don't move the map.
    if (selectedKey !== this.focusedKey) {
      this.focusedKey = selectedKey;
      const c = selectedKey ? wanted.get(selectedKey) : undefined;
      const view = this.map.getBounds?.();
      if (c && !(view && view.contains({ lat: c.lat, lng: c.lng }))) this.map.panTo({ lat: c.lat, lng: c.lng });
    }
  }

  /** Shows every square; waits for an answer that has one, so the map doesn't stay on Riyadh by mistake. */
  private frame(cells: RideDemandCell[], size: number, frameKey: string): void {
    const g = (window as any).google.maps;
    if (!cells.length) return;
    this.framedKey = frameKey;
    const bounds = new g.LatLngBounds();
    cells.forEach((c) => {
      const b = demandCellBounds(c, size);
      bounds.extend({ lat: b.north, lng: b.east });
      bounds.extend({ lat: b.south, lng: b.west });
    });
    this.map.fitBounds(bounds, { top: 40, bottom: 40, left: 40, right: 40 });
    g.event?.addListenerOnce?.(this.map, 'idle', () => {
      if ((this.map?.getZoom() ?? 0) > FRAME_MAX_ZOOM) this.map.setZoom(FRAME_MAX_ZOOM);
    });
  }
}
