import { HttpErrorResponse } from '@angular/common/http';
import { parseRideTripsError } from './ride-trips-errors';
import { parseRidePricingError } from './ride-pricing-errors';

const err = (status: number, errorCode?: string, message?: string) =>
  new HttpErrorResponse({ status, error: errorCode ? { success: false, errorCode, message: message ?? errorCode } : null });

describe('parseRideTripsError (TAS-3596)', () => {
  it('maps every code of the guide to where it shows', () => {
    expect(parseRideTripsError(err(404, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
    expect(parseRideTripsError(err(400, 'ADMIN_TRIPS_FILTER_INVALID')).target).toBe('filter');
    expect(parseRideTripsError(err(400, 'TRIP_REASON_REQUIRED')).target).toBe('reason');
    expect(parseRideTripsError(err(400, 'TRIP_REASON_TOO_LONG')).messageKey).toBe('d3.ride.trips.errors.reasonTooLong');
    expect(parseRideTripsError(err(404, 'TRIP_NOT_FOUND')).target).toBe('notFound');
    expect(parseRideTripsError(err(409, 'TRIP_INVALID_TRANSITION')).target).toBe('transition');
  });

  it('falls back on the status when the code is unknown or missing', () => {
    expect(parseRideTripsError(err(403)).target).toBe('forbidden');
    expect(parseRideTripsError(err(404)).target).toBe('notFound');
    expect(parseRideTripsError(err(409)).target).toBe('transition');
    expect(parseRideTripsError(new HttpErrorResponse({ status: 0 })).messageKey).toBe('d3.ride.trips.errors.network');
    expect(parseRideTripsError(err(500, 'SOMETHING_NEW')).target).toBe('general');
    expect(parseRideTripsError(new Error('boom')).target).toBe('general');
  });

  it('keeps a readable server message but not one that only repeats the code', () => {
    expect(parseRideTripsError(err(400, 'TRIP_REASON_REQUIRED', 'السبب مطلوب.')).serverMessage).toBe('السبب مطلوب.');
    expect(parseRideTripsError(err(400, 'TRIP_REASON_REQUIRED')).serverMessage).toBeNull();
  });
});

describe('parseRidePricingError (TAS-3596)', () => {
  it('maps the pricing codes', () => {
    expect(parseRidePricingError(err(400, 'PRICING_RULE_VALUE_INVALID')).target).toBe('amounts');
    expect(parseRidePricingError(err(400, 'PRICING_RULE_EFFECTIVE_FROM_INVALID')).target).toBe('effectiveFrom');
    expect(parseRidePricingError(err(404, 'ZONE_NOT_FOUND')).target).toBe('scope');
    expect(parseRidePricingError(err(404, 'CATEGORY_NOT_FOUND')).messageKey).toBe('d3.ride.pricing.errors.categoryNotFound');
    expect(parseRidePricingError(err(409, 'PRICING_RULE_VERSION_CONFLICT')).target).toBe('conflict');
    expect(parseRidePricingError(err(404, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
    expect(parseRidePricingError(err(403)).target).toBe('forbidden');
    expect(parseRidePricingError(err(500)).target).toBe('general');
  });
});
