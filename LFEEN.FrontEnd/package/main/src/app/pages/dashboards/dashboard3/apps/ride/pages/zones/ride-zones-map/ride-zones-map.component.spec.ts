import { ComponentFixture, TestBed, fakeAsync, flush, flushMicrotasks } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RideZone } from '../../../interfaces/ride-zones.model';
import { RideZoneCircle, RideZonesMapComponent } from './ride-zones-map.component';

/**
 * BUG-4623: the edit dialog's map opens on the edited zone's circle (not on all of Saudi Arabia),
 * and nothing else about the map changes. A small fake of Google Maps records what the map does.
 */

const latLng = (lat: number, lng: number) => ({ lat: () => lat, lng: () => lng });

class FakeBounds {
  parts: any[] = [];
  union(b: any) {
    // Like Google: anything but bounds throws "InvalidValueError: not a LatLngBounds".
    if (!b) throw new Error('InvalidValueError: not a LatLngBounds');
    this.parts.push(b);
    return this;
  }
  contains() { return true; }
}

class FakeMap {
  static last: FakeMap;
  zoom: number;
  fits: FakeBounds[] = [];
  pans: any[] = [];
  constructor(_: HTMLElement, opts: any) { this.zoom = opts.zoom; FakeMap.last = this; }
  addListener() { return { remove() {} }; }
  fitBounds(b: FakeBounds) { this.fits.push(b); }
  getZoom() { return this.zoom; }
  setZoom(z: number) { this.zoom = z; }
  setCenter() {}
  panTo(c: any) { this.pans.push(c); }
  getBounds() { return new FakeBounds(); }
}

class FakeCircle {
  static all: FakeCircle[] = [];
  center: any = null;
  /** Like Google: a new Circle has no radius (undefined) until one is set. */
  radius: number | undefined = undefined;
  constructor(opts: any = {}) { FakeCircle.all.push(this); this.setOptions(opts); }
  setOptions(o: any) {
    if (o.center) this.center = latLng(o.center.lat, o.center.lng);
    if (o.radius != null) this.radius = o.radius;
  }
  setMap() {}
  addListener() { return { remove() {} }; }
  getCenter() { return this.center; }
  setCenter(c: any) { this.center = latLng(c.lat, c.lng); }
  getRadius() { return this.radius; }
  setRadius(r: number) { this.radius = r; }
  /** Like Google: null until the circle has both a centre and a radius. */
  getBounds() { return this.center && this.radius != null ? { circle: this } : null; }
}

class FakeMarker {
  constructor(_: any = {}) {}
  setOptions() {}
  setPosition() {}
  setMap() {}
}

/** 'idle' listeners wait here until the test lets the map settle. */
let idle: Array<() => void> = [];
const settle = () => { const run = idle; idle = []; run.forEach((f) => f()); };

const ZONES: RideZone[] = [
  { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah', centerLatitude: 21.5433, centerLongitude: 39.1728, radiusMeters: 30_000, isActive: true },
  { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', centerLatitude: 24.7136, centerLongitude: 46.6753, radiusMeters: 50_000, isActive: true },
] as RideZone[];

const JEDDAH: RideZoneCircle = { lat: 21.5433, lng: 39.1728, radiusMeters: 30_000 };

describe('RideZonesMapComponent picker (BUG-4623)', () => {
  let fixture: ComponentFixture<RideZonesMapComponent>;

  /** The circle the admin edits: the edited zone itself is left out of the faint ones, so it is the only Jeddah circle. */
  const draft = () => FakeCircle.all.find((c) => c.center?.lat() === JEDDAH.lat)!;
  /** Did the last fit cover exactly the edited circle? */
  const lastFitIsDraft = () => {
    const fit = FakeMap.last.fits[FakeMap.last.fits.length - 1];
    return !!fit && fit.parts.length === 1 && fit.parts[0].circle === draft();
  };

  function setup(inputs: { editingCode: string | null; circle: RideZoneCircle | null }) {
    FakeCircle.all = [];
    idle = [];
    (window as any).google = {
      maps: {
        Map: FakeMap,
        Circle: FakeCircle,
        Marker: FakeMarker,
        LatLngBounds: FakeBounds,
        Size: class {},
        Point: class {},
        SymbolPath: { CIRCLE: 0 },
        event: { addListenerOnce: (_: any, type: string, f: () => void) => { if (type === 'idle') idle.push(f); } },
      },
    };
    TestBed.configureTestingModule({
      imports: [RideZonesMapComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [{ provide: GoogleMapsLoaderService, useValue: { load: () => Promise.resolve() } }],
    });
    fixture = TestBed.createComponent(RideZonesMapComponent);
    fixture.componentRef.setInput('mode', 'picker');
    fixture.componentRef.setInput('zones', ZONES);
    fixture.componentRef.setInput('editingCode', inputs.editingCode);
    fixture.componentRef.setInput('circle', inputs.circle);
    fixture.detectChanges();
    flushMicrotasks(); // the SDK "loads"
    fixture.detectChanges();
  }

  afterEach(() => {
    fixture?.destroy();
    delete (window as any).google;
  });

  it('edit: opens on the edited zone circle, capped so a small zone still shows a ring', fakeAsync(() => {
    setup({ editingCode: 'jeddah', circle: JEDDAH });
    // The circle is really drawn with the zone's radius (it used to stay without one).
    expect(draft().radius).toBe(30_000);
    expect(lastFitIsDraft()).toBeTrue();
    FakeMap.last.zoom = 16; // what Google would pick for a tiny zone
    settle();
    expect(FakeMap.last.zoom).toBeLessThanOrEqual(14);
    flush();
  }));

  it('edit: fits the circle even when the other zones were fitted first (the reported path)', fakeAsync(() => {
    setup({ editingCode: 'jeddah', circle: null });
    const before = FakeMap.last.fits.length;
    expect(before).toBe(1); // the other zones (Riyadh)
    fixture.componentRef.setInput('circle', JEDDAH);
    fixture.detectChanges();
    expect(FakeMap.last.fits.length).toBe(before + 1);
    expect(lastFitIsDraft()).toBeTrue();
    flush();
  }));

  it('edit: fits again once the map settles, but never after the admin touches the map', fakeAsync(() => {
    setup({ editingCode: 'jeddah', circle: JEDDAH });
    const n = FakeMap.last.fits.length;
    settle(); // first idle after the dialog opened
    expect(FakeMap.last.fits.length).toBeGreaterThan(n);
    expect(lastFitIsDraft()).toBeTrue();

    // A second map: the admin drags it before it settles → no automatic jump back.
    fixture.destroy();
    TestBed.resetTestingModule();
    setup({ editingCode: 'jeddah', circle: JEDDAH });
    const m = FakeMap.last.fits.length;
    fixture.nativeElement.querySelector('.rz-map-canvas').dispatchEvent(new Event('pointerdown'));
    settle();
    expect(FakeMap.last.fits.length).toBe(m);
    flush();
  }));

  it('edit: moving the centre from the form later only pans (no zoom jump), as before', fakeAsync(() => {
    setup({ editingCode: 'jeddah', circle: JEDDAH });
    const n = FakeMap.last.fits.length;
    fixture.componentRef.setInput('circle', { ...JEDDAH, lat: 21.6 });
    fixture.detectChanges();
    expect(FakeMap.last.fits.length).toBe(n);
    flush();
  }));

  it('add: unchanged — the zones are fitted, then a new circle only pans', fakeAsync(() => {
    setup({ editingCode: null, circle: null });
    expect(FakeMap.last.fits.length).toBe(1);
    fixture.componentRef.setInput('circle', { lat: 21.4, lng: 39.8, radiusMeters: 10_000 });
    fixture.detectChanges();
    expect(FakeMap.last.fits.length).toBe(1);
    settle();
    expect(FakeMap.last.fits.length).toBe(1);
    flush();
  }));
});
