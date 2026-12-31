import { HttpErrorResponse } from '@angular/common/http';
import { RideDemandCell } from '../interfaces/ride-demand-map.model';
import { parseRideDemandError } from './ride-demand-map-errors';
import {
  demandCellBounds, demandCellKey, driversUnavailable, pressureCells, readDemandState, toDemandMap,
} from './ride-demand-map-normalize';

/** Ride's final contract (TAS-4204 → TAS-4211). */
const CONTRACT = {
  generatedAtUtc: '2027-01-10T10:00:00Z',
  cellSizeMeters: 800,
  minutes: 15,
  zoneCode: 'riyadh',
  categoryKey: 'economy',
  summary: { requests: 120, riders: 96, noCaptain: 9, onlineDrivers: 64 },
  cells: [
    { lat: 24.77336, lng: 46.67511, level: 'high', requests: 14, riders: 9, noCaptain: 3, onlineDrivers: 1, nearbyDrivers: 2 },
  ],
};

const cell = (o: Partial<RideDemandCell> = {}): RideDemandCell => ({
  lat: 24.7, lng: 46.7, level: 'normal', requests: 0, riders: 0, noCaptain: 0, onlineDrivers: 0, nearbyDrivers: 0, ...o,
});

describe('Ride demand map normalize (TAS-4211)', () => {
  it('keeps every number of the contract exactly as Ride sent it', () => {
    const m = toDemandMap(CONTRACT);
    expect(m.generatedAtUtc).toBe('2027-01-10T10:00:00Z');
    expect(m.cellSizeMeters).toBe(800);
    expect(m.minutes).toBe(15);
    expect(m.zoneCode).toBe('riyadh');
    expect(m.categoryKey).toBe('economy');
    expect(m.summary).toEqual({ requests: 120, riders: 96, noCaptain: 9, onlineDrivers: 64 });
    expect(m.cells).toEqual([
      { lat: 24.77336, lng: 46.67511, level: 'high', requests: 14, riders: 9, noCaptain: 3, onlineDrivers: 1, nearbyDrivers: 2 },
    ]);
  });

  it('keeps null captains and level as null (shown "unavailable", never 0)', () => {
    const m = toDemandMap({
      ...CONTRACT,
      summary: { ...CONTRACT.summary, onlineDrivers: null },
      cells: [{ lat: 24.7, lng: 46.7, level: null, requests: 5, riders: 4, noCaptain: 1, onlineDrivers: null, nearbyDrivers: null }],
    });
    expect(m.summary.onlineDrivers).toBeNull();
    expect(m.cells[0].level).toBeNull();
    expect(m.cells[0].onlineDrivers).toBeNull();
    expect(m.cells[0].nearbyDrivers).toBeNull();
    expect(driversUnavailable(m)).toBeTrue();
    expect(driversUnavailable(toDemandMap(CONTRACT))).toBeFalse();
  });

  it('all zones / all categories come back as null; an unknown level reads null', () => {
    const m = toDemandMap({ ...CONTRACT, zoneCode: null, categoryKey: null, cells: [{ lat: 1, lng: 2, level: 'extreme' }] });
    expect(m.zoneCode).toBeNull();
    expect(m.categoryKey).toBeNull();
    expect(m.cells[0].level).toBeNull();
  });

  it('drops squares without a valid centre and survives an empty or odd answer', () => {
    const m = toDemandMap({ cells: [{ lat: 'x', lng: 46 }, { lat: 95, lng: 46 }, null, { lat: 24, lng: 46, level: 'HIGH' }] });
    expect(m.cells.length).toBe(1);
    expect(m.cells[0].level).toBe('high');
    expect(m.cellSizeMeters).toBe(800);
    expect(m.summary).toEqual({ requests: 0, riders: 0, noCaptain: 0, onlineDrivers: null });
    expect(toDemandMap(null).cells).toEqual([]);
  });

  it('draws a square at its real size: 800 m a side around the centre', () => {
    const b = demandCellBounds({ lat: 24.7, lng: 46.7 }, 800);
    const metersNS = (b.north - b.south) * 111_320;
    const metersEW = (b.east - b.west) * 111_320 * Math.cos((24.7 * Math.PI) / 180);
    expect(metersNS).toBeCloseTo(800, 3);
    expect(metersEW).toBeCloseTo(800, 3);
    expect((b.north + b.south) / 2).toBeCloseTo(24.7, 9);
  });

  it('a square keeps its key across refreshes (its centre)', () => {
    expect(demandCellKey({ lat: 24.773361, lng: 46.675112 })).toBe('24.77336,46.67511');
  });

  it('lists high then medium squares by riders; normal squares stay off the list', () => {
    const list = pressureCells([
      cell({ level: 'medium', riders: 20 }),
      cell({ level: 'high', riders: 5, lat: 1 }),
      cell({ level: 'normal', riders: 50, lat: 2 }),
      cell({ level: 'high', riders: 9, lat: 3 }),
    ]);
    expect(list.map((c) => [c.level, c.riders])).toEqual([['high', 9], ['high', 5], ['medium', 20]]);
  });

  it('without the captains’ locations, every square with requests is listed by riders', () => {
    const list = pressureCells([
      cell({ level: null, requests: 3, riders: 2 }),
      cell({ level: null, requests: 0, riders: 0, lat: 1 }),
      cell({ level: null, requests: 8, riders: 6, lat: 2 }),
    ]);
    expect(list.map((c) => c.riders)).toEqual([6, 2]);
  });

  it('reads the page filters from the URL; anything else means all and 15 minutes', () => {
    expect(readDemandState({ zone: 'riyadh', category: 'economy', minutes: '30' })).toEqual({ zone: 'riyadh', category: 'economy', minutes: 30 });
    expect(readDemandState({ zone: '<x>', category: '', minutes: '7' })).toEqual({ zone: null, category: null, minutes: 15 });
    expect(readDemandState({})).toEqual({ zone: null, category: null, minutes: 15 });
  });
});

describe('Ride demand map errors (TAS-4211)', () => {
  const http = (status: number, errorCode?: string) => new HttpErrorResponse({ status, error: errorCode ? { errorCode } : null });

  it('maps the relay answers to where the page shows them', () => {
    expect(parseRideDemandError(http(400, 'DEMAND_MAP_FILTER_INVALID')).target).toBe('filter');
    expect(parseRideDemandError(http(404, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
    expect(parseRideDemandError(http(403)).target).toBe('forbidden');
    expect(parseRideDemandError(http(404)).target).toBe('unavailable');
    expect(parseRideDemandError(http(0)).messageKey).toBe('d3.ride.demandMap.errors.network');
    expect(parseRideDemandError(http(500)).target).toBe('general');
  });
});
