import { HttpErrorResponse } from '@angular/common/http';
import { parseRideZonesError } from './ride-zones-errors';

describe('parseRideZonesError (TAS-3541)', () => {
  const err = (status: number, errorCode?: string, message = 'English text from Ride') =>
    new HttpErrorResponse({ status, error: { success: false, message, errorCode, data: null } });

  it('puts field errors under their field by errorCode, not by message', () => {
    expect(parseRideZonesError(err(409, 'ZONE_CODE_TAKEN'))).toEqual(
      jasmine.objectContaining({ target: 'code', messageKey: 'd3.ride.zones.errors.zoneCodeTaken' })
    );
    expect(parseRideZonesError(err(400, 'ZONE_RADIUS_INVALID')).target).toBe('radius');
    expect(parseRideZonesError(err(400, 'ZONE_POINT_INVALID')).target).toBe('point');
    expect(parseRideZonesError(err(400, 'CATEGORY_NAME_REQUIRED')).target).toBe('name');
    expect(parseRideZonesError(err(400, 'CATEGORY_SEATS_INVALID')).target).toBe('seats');
    expect(parseRideZonesError(err(400, 'CATEGORY_SORT_ORDER_INVALID')).target).toBe('sortOrder');
    expect(parseRideZonesError(err(409, 'CATEGORY_KEY_TAKEN')).target).toBe('code');
  });

  it('shows not-found as a general message and not-configured as the unavailable state', () => {
    expect(parseRideZonesError(err(404, 'ZONE_NOT_FOUND')).target).toBe('general');
    expect(parseRideZonesError(err(404, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
  });

  it('falls back to a general message for unknown codes, 500s and network errors', () => {
    expect(parseRideZonesError(err(500)).messageKey).toBe('d3.ride.zones.errors.general');
    expect(parseRideZonesError(err(400, 'SOMETHING_NEW')).target).toBe('general');
    expect(parseRideZonesError(new HttpErrorResponse({ status: 0 })).messageKey).toBe('d3.ride.zones.errors.general');
    expect(parseRideZonesError(err(403)).messageKey).toBe('d3.ride.zones.errors.forbidden');
    expect(parseRideZonesError(new Error('boom')).target).toBe('general');
  });
});
