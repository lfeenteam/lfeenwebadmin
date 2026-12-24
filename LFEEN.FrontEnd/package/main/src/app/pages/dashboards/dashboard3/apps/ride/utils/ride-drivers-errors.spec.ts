import { HttpErrorResponse } from '@angular/common/http';
import { parseRideDriversError, readBlobError } from './ride-drivers-errors';

const http = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

describe('parseRideDriversError (TAS-3518)', () => {
  it('shows the server message as is for a refused step (409)', () => {
    const e = parseRideDriversError(http(409, { errorCode: 'DRIVER_PROFILE_INVALID_TRANSITION', message: 'لا يمكن اعتماد الكابتن مرتين.' }));
    expect(e.target).toBe('general');
    expect(e.serverMessage).toBe('لا يمكن اعتماد الكابتن مرتين.');
    expect(e.messageKey).toBe('d3.ride.drivers.errors.invalidTransition');
  });

  it('puts reason errors under the reason field', () => {
    expect(parseRideDriversError(http(400, { errorCode: 'DRIVER_PROFILE_REASON_REQUIRED' })).target).toBe('reason');
    const long = parseRideDriversError(http(400, { errorCode: 'DRIVER_PROFILE_REASON_TOO_LONG', message: '' }));
    expect(long.target).toBe('reason');
    expect(long.serverMessage).toBeNull();
    expect(long.messageKey).toBe('d3.ride.drivers.errors.reasonTooLong');
  });

  it('knows the registration and Nafath codes, and the unavailable relay', () => {
    expect(parseRideDriversError(http(409, { errorCode: 'DRIVER_REGISTRATION_INCOMPLETE' })).messageKey).toBe('d3.ride.drivers.errors.registrationIncomplete');
    expect(parseRideDriversError(http(400, { errorCode: 'DRIVER_IDENTITY_BY_NAFATH' })).messageKey).toBe('d3.ride.drivers.errors.identityByNafath');
    expect(parseRideDriversError(http(503, { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' })).target).toBe('unavailable');
  });

  it('sends the vehicle category codes to the picker, not to the page (TAS-3536)', () => {
    const required = parseRideDriversError(http(409, { errorCode: 'DRIVER_VEHICLE_CATEGORY_REQUIRED', message: 'حدّد فئة المركبة.' }));
    expect(required.target).toBe('category');
    expect(required.serverMessage).toBe('حدّد فئة المركبة.');
    expect(parseRideDriversError(http(400, { errorCode: 'CATEGORY_NOT_AVAILABLE' })).messageKey).toBe('d3.ride.drivers.errors.categoryNotAvailable');
    // A 404 for the car only: the captain is there, so not the "not found" page.
    expect(parseRideDriversError(http(404, { errorCode: 'DRIVER_VEHICLE_NOT_FOUND' })).target).toBe('category');
  });

  it('maps 403, 404, a bare 409 and a network failure', () => {
    expect(parseRideDriversError(http(403, null)).target).toBe('forbidden');
    expect(parseRideDriversError(http(404, null)).target).toBe('notFound');
    expect(parseRideDriversError(http(409, null)).messageKey).toBe('d3.ride.drivers.errors.invalidTransition');
    const net = parseRideDriversError(http(0, null));
    expect(net.messageKey).toBe('d3.ride.drivers.errors.network');
    expect(net.serverMessage).toBeNull();
    expect(parseRideDriversError(new Error('x')).target).toBe('general');
  });

  it('reads the JSON error out of a blob answer (file requests)', async () => {
    const blob = new Blob([JSON.stringify({ errorCode: 'DRIVER_PROFILE_INVALID_TRANSITION', message: 'm' })], { type: 'application/json' });
    const e = parseRideDriversError(await readBlobError(http(409, blob)));
    expect(e.errorCode).toBe('DRIVER_PROFILE_INVALID_TRANSITION');
    expect(e.serverMessage).toBe('m');
    const broken = parseRideDriversError(await readBlobError(http(500, new Blob(['<html>']))));
    expect(broken.target).toBe('general');
  });
});
