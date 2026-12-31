import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Observable, of, throwError } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RideDemandMap, RideDemandQuery } from '../../interfaces/ride-demand-map.model';
import { RideDemandMapApi } from '../../services/ride-demand-map.service';
import { toDemandMap } from '../../utils/ride-demand-map-normalize';
import { RideDemandMapComponent } from './ride-demand-map.component';

const answer = (o: Record<string, unknown> = {}): RideDemandMap => toDemandMap({
  generatedAtUtc: '2027-01-10T10:00:00Z',
  cellSizeMeters: 800,
  minutes: 15,
  zoneCode: null,
  categoryKey: null,
  summary: { requests: 120, riders: 96, noCaptain: 9, onlineDrivers: 64 },
  cells: [
    { lat: 24.77, lng: 46.67, level: 'high', requests: 14, riders: 9, noCaptain: 3, onlineDrivers: 1, nearbyDrivers: 2 },
    { lat: 24.70, lng: 46.70, level: 'medium', requests: 6, riders: 5, noCaptain: 0, onlineDrivers: 2, nearbyDrivers: 4 },
    { lat: 24.60, lng: 46.60, level: 'normal', requests: 0, riders: 0, noCaptain: 0, onlineDrivers: 5, nearbyDrivers: 6 },
  ],
  ...o,
});

describe('RideDemandMapComponent (TAS-4211)', () => {
  let fixture: ComponentFixture<RideDemandMapComponent>;
  let calls: RideDemandQuery[];
  let respond: (q: RideDemandQuery) => Observable<RideDemandMap>;

  const el = (): HTMLElement => fixture.nativeElement;
  const text = () => el().textContent ?? '';

  function setup() {
    calls = [];
    const api: RideDemandMapApi = {
      load: (q) => { calls.push(q); return respond(q); },
      zones: () => of([{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }]),
      categories: () => of([{ code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy' }]),
    };
    TestBed.configureTestingModule({
      imports: [RideDemandMapComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideRouter([{ path: '**', component: RideDemandMapComponent }]),
        { provide: RideDemandMapApi, useValue: api },
        // No Google Maps in tests: the canvas shows its fallback and the rest of the page works.
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise(() => undefined) } },
      ],
    });
    fixture = TestBed.createComponent(RideDemandMapComponent);
    fixture.detectChanges();
  }

  beforeEach(() => {
    respond = () => of(answer());
  });

  afterEach(() => fixture?.destroy());

  it('shows Ride’s summary exactly as sent (nothing added up from the squares)', () => {
    setup();
    expect(calls[0]).toEqual({ zone: null, category: null, minutes: 15 });
    const kpi = (k: string) => el().querySelector(`[data-kpi="${k}"] .rs-kpi-value`)?.textContent?.trim();
    expect(kpi('requests')).toBe('120');
    expect(kpi('riders')).toBe('96');
    expect(kpi('noCaptain')).toBe('9');
    expect(kpi('onlineDrivers')).toBe('64');
  });

  it('lists the high and medium squares, most pressing first; normal squares stay off the table', () => {
    setup();
    const rows = el().querySelectorAll('.rdm-table tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('24.7700, 46.6700');
    expect(fixture.componentInstance.mapCells().length).toBe(2);
    fixture.componentInstance.showAllSquares.set(true);
    expect(fixture.componentInstance.mapCells().length).toBe(3);
  });

  it('a row selects its square (and again unselects it)', () => {
    setup();
    const row = el().querySelector<HTMLElement>('.rdm-table tbody tr')!;
    row.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selectedKey()).toBe('24.77000,46.67000');
    expect(row.classList).toContain('is-selected');
    row.click();
    expect(fixture.componentInstance.selectedKey()).toBeNull();
  });

  it('sends the zone, category and window to the relay and keeps them in the URL', fakeAsync(() => {
    setup();
    const cmp = fixture.componentInstance;
    cmp.setZone('riyadh');
    cmp.setCategory('economy');
    cmp.setMinutes(60);
    tick();
    expect(calls.at(-1)).toEqual({ zone: 'riyadh', category: 'economy', minutes: 60 });
    const url = TestBed.inject(Router).url;
    expect(url).toContain('zone=riyadh');
    expect(url).toContain('category=economy');
    expect(url).toContain('minutes=60');
    discardPeriodicTasks();
  }));

  it('a filter Ride refuses (400) goes back to every zone, every category and 15 minutes, with a message', fakeAsync(() => {
    respond = (q) => (q.zone === 'xyz'
      ? throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'DEMAND_MAP_FILTER_INVALID' } }))
      : of(answer()));
    setup();
    fixture.componentInstance.setZone('xyz');
    tick();
    fixture.detectChanges();
    expect(calls.at(-1)).toEqual({ zone: null, category: null, minutes: 15 });
    expect(fixture.componentInstance.filterReset()).toBeTrue();
    expect(text()).toContain('d3.ride.demandMap.errors.filter');
    discardPeriodicTasks();
  }));

  it('Ride not connected (404 RIDE_ADMIN_NOT_CONFIGURED) shows the "not connected" state', () => {
    respond = () => throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } }));
    setup();
    expect(fixture.componentInstance.status()).toBe('unavailable');
    expect(text()).toContain('d3.ride.demandMap.blocker.unavailable.title');
  });

  it('403 shows the "no permission" state without a retry button', () => {
    respond = () => throwError(() => new HttpErrorResponse({ status: 403 }));
    setup();
    expect(fixture.componentInstance.status()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker .rd-btn')).toBeNull();
  });

  it('captains’ locations unavailable: "unavailable" instead of zero, and a note', () => {
    respond = () => of(answer({
      summary: { requests: 10, riders: 8, noCaptain: 1, onlineDrivers: null },
      cells: [{ lat: 24.7, lng: 46.7, level: null, requests: 10, riders: 8, noCaptain: 1, onlineDrivers: null, nearbyDrivers: null }],
    }));
    setup();
    expect(el().querySelector('[data-kpi="onlineDrivers"] .rs-kpi-value')?.textContent).toContain('d3.ride.demandMap.unavailable');
    expect(text()).toContain('d3.ride.demandMap.driversUnavailable');
    const row = el().querySelector('.rdm-table tbody tr')!;
    expect(row.textContent).toContain('d3.ride.demandMap.unavailable');
    expect(row.textContent).not.toMatch(/\b0\b.*\b0\b.*\b0\b/);
  });

  it('a failed refresh keeps the last answer and says so', () => {
    setup();
    respond = () => throwError(() => new HttpErrorResponse({ status: 500 }));
    fixture.componentInstance.load(true);
    fixture.detectChanges();
    expect(fixture.componentInstance.status()).toBe('ready');
    expect(fixture.componentInstance.stale()).toBeTrue();
    expect(el().querySelectorAll('.rdm-table tbody tr').length).toBe(2);
  });

  it('reloads every minute while the tab is visible', fakeAsync(() => {
    setup();
    const before = calls.length;
    tick(60_000);
    expect(calls.length).toBe(before + 1);
    fixture.destroy();
    tick(60_000);
    expect(calls.length).toBe(before + 1);
  }));

  it('shows the "approximate colour" hint only with all categories', fakeAsync(() => {
    setup();
    expect(el().querySelector('.rdm-hint')).not.toBeNull();
    fixture.componentInstance.setCategory('economy');
    tick();
    fixture.detectChanges();
    expect(el().querySelector('.rdm-hint')).toBeNull();
    discardPeriodicTasks();
  }));
});
