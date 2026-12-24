import { HttpErrorResponse } from '@angular/common/http';
import { parseRideFinanceError, readFinanceErrorBody } from './ride-finance-errors';

const http = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

describe('parseRideFinanceError (TAS-3724)', () => {
  it('maps RIDE_ADMIN_NOT_CONFIGURED (404) to the unavailable page state', () => {
    const e = parseRideFinanceError(http(404, { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' }));
    expect(e.target).toBe('unavailable');
    expect(e.messageKey).toBe('d3.ride.finance.errors.unavailable');
  });

  it('maps ADMIN_TRIPS_FILTER_INVALID (400) to the filter, keeping the relay message', () => {
    const e = parseRideFinanceError(http(400, { errorCode: 'ADMIN_TRIPS_FILTER_INVALID', message: 'Unknown zone: xyz' }));
    expect(e.target).toBe('filter');
    expect(e.message).toBe('Unknown zone: xyz');
  });

  it('maps 403 to forbidden, 0 to network, anything else to general', () => {
    expect(parseRideFinanceError(http(403, null)).target).toBe('forbidden');
    expect(parseRideFinanceError(http(0, null)).messageKey).toBe('d3.ride.finance.errors.network');
    expect(parseRideFinanceError(http(500, null)).target).toBe('general');
    expect(parseRideFinanceError(new Error('x')).target).toBe('general');
  });

  it('reads a JSON error body that came back as a Blob (CSV export)', async () => {
    const blob = new Blob([JSON.stringify({ errorCode: 'ADMIN_TRIPS_FILTER_INVALID' })], { type: 'application/json' });
    const body = await readFinanceErrorBody(blob);
    expect(body?.['errorCode']).toBe('ADMIN_TRIPS_FILTER_INVALID');
    expect(await readFinanceErrorBody(new Blob(['not json']))).toBeNull();
  });
});
