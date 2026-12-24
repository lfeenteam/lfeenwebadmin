import { splitRideDrivers } from './sidebar.service';

describe('splitRideDrivers (TAS-3518)', () => {
  it('turns the one ride-drivers entry into approvals + captains, each on its own path', () => {
    const [approvals, captains] = splitRideDrivers({
      id: '42', key: 'ride-drivers', title: 'الكباتن', icon: 'user', link: '/d3/ride/captains', group: null, platform: 'ride',
    });
    expect(approvals).toEqual(jasmine.objectContaining({
      id: '42:approvals', key: 'ride-drivers-approvals', title: '', translationKey: 'd3.ride.nav.pages.approvals', link: '/d3/ride/approvals', platform: 'ride',
    }));
    expect(captains).toEqual(jasmine.objectContaining({
      id: '42', key: 'ride-drivers', title: '', translationKey: 'd3.ride.nav.pages.captains', link: '/d3/ride/captains', platform: 'ride',
    }));
    // Distinct ids / links, so the menu tracks and highlights them separately.
    expect(approvals.id).not.toBe(captains.id);
    expect(approvals.link).not.toBe(captains.link);
  });
});
