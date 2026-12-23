import { HttpErrorResponse } from '@angular/common/http';
import { parseRideCommissionError } from './ride-commission-errors';

const http = (status: number, errorCode?: string) => new HttpErrorResponse({ status, error: errorCode ? { errorCode } : null });

describe('parseRideCommissionError (TAS-3687)', () => {
  it('sends each relay code to its field', () => {
    expect(parseRideCommissionError(http(400, 'COMMISSION_RULE_VALUE_INVALID')).target).toBe('amounts');
    expect(parseRideCommissionError(http(400, 'COMMISSION_RULE_MAX_BELOW_MIN')).target).toBe('maximum');
    expect(parseRideCommissionError(http(400, 'COMMISSION_RULE_EFFECTIVE_FROM_INVALID')).target).toBe('effectiveFrom');
    expect(parseRideCommissionError(http(404, 'ZONE_NOT_FOUND')).target).toBe('scope');
    expect(parseRideCommissionError(http(404, 'CATEGORY_NOT_FOUND')).messageKey).toBe('d3.ride.commission.errors.categoryNotFound');
    expect(parseRideCommissionError(http(409, 'COMMISSION_RULE_VERSION_CONFLICT')).target).toBe('conflict');
    expect(parseRideCommissionError(http(503, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
  });

  it('falls back on the status', () => {
    expect(parseRideCommissionError(http(403)).target).toBe('forbidden');
    expect(parseRideCommissionError(http(409)).target).toBe('conflict');
    expect(parseRideCommissionError(http(0)).messageKey).toBe('d3.ride.commission.errors.network');
    expect(parseRideCommissionError(http(500)).target).toBe('general');
    expect(parseRideCommissionError(new Error('x')).target).toBe('general');
  });
});
