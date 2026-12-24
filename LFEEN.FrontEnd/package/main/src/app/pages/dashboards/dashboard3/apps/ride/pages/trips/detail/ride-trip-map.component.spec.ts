import { bearing } from './ride-trip-map.component';
import { toTripDetail } from '../../../utils/ride-trips-normalize';

describe('Ride trip map (TAS-3596)', () => {
  it('turns the car the way the captain moved (0 = north, clockwise)', () => {
    const at = { lat: 24.7, lng: 46.6 };
    expect(Math.round(bearing(at, { lat: 24.71, lng: 46.6 }))).toBe(0); // north
    expect(Math.round(bearing(at, { lat: 24.7, lng: 46.61 }))).toBe(90); // east
    expect(Math.round(bearing(at, { lat: 24.69, lng: 46.6 }))).toBe(180); // south
    expect(Math.round(bearing(at, { lat: 24.7, lng: 46.59 }))).toBe(270); // west
  });

  it('reads the heading the relay may send with the captain\'s location', () => {
    const d = toTripDetail({ trip: { driverLocation: { latitude: 24.7, longitude: 46.6, bearing: 135 } } }, 't');
    expect(d.trip.driverLocation?.heading).toBe(135);
    expect(toTripDetail({ trip: { driverLocation: { latitude: 24.7, longitude: 46.6 } } }, 't').trip.driverLocation?.heading).toBeNull();
  });
});
