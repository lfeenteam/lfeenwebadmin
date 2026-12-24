import { PAGE_FLAGS } from '../../../../config/page-flags';
import { platformLanding, platformOfUrl, rideAddedLocally, serverSendsPlatforms, storedPlatforms } from './platform.service';

describe('platform landing (Lfeen / Lfeen Ride, TAS-3677)', () => {
  const originalFlag = PAGE_FLAGS['ride'];
  const keys = ['d3_platforms', 'd3_last_platform', 'd3_platform_auto_open'];

  const both = {
    platforms: [
      { key: 'lfeen', name: 'لفين', description: '' },
      { key: 'ride', name: 'لفين رايد', description: '' },
    ],
    defaultPlatform: 'lfeen',
    showPicker: true,
  };
  const rideOnly = {
    platforms: [{ key: 'ride', name: 'لفين رايد', description: '' }],
    defaultPlatform: 'ride',
    showPicker: false,
  };
  const store = (value: unknown) => localStorage.setItem('d3_platforms', JSON.stringify(value));

  beforeEach(() => {
    keys.forEach((k) => localStorage.removeItem(k));
    PAGE_FLAGS['ride'] = true;
  });

  afterEach(() => {
    PAGE_FLAGS['ride'] = originalFlag;
    keys.forEach((k) => localStorage.removeItem(k));
  });

  it('keeps the usual admin landing while the ride flag is off', () => {
    PAGE_FLAGS['ride'] = false;
    store(rideOnly);
    expect(platformLanding()).toBeNull();
  });

  it('keeps the usual admin landing until the platforms are read', () => {
    expect(platformLanding()).toBeNull();
  });

  it('goes straight into the only platform (no picker)', () => {
    store(rideOnly);
    expect(platformLanding()).toBe('ride');
  });

  it('opens the picker the first time for an admin with both platforms', () => {
    store(both);
    expect(platformLanding()).toBe('picker');
  });

  it('opens the last platform used while auto-open is on', () => {
    store(both);
    localStorage.setItem('d3_last_platform', 'ride');
    localStorage.setItem('d3_platform_auto_open', 'true');
    expect(platformLanding()).toBe('ride');
  });

  it('auto-open is off until the admin ticks it: the picker shows, even with a last platform', () => {
    store(both);
    localStorage.setItem('d3_last_platform', 'ride');
    expect(platformLanding()).toBe('picker');
  });

  it('opens the picker when auto-open is off', () => {
    store(both);
    localStorage.setItem('d3_last_platform', 'ride');
    localStorage.setItem('d3_platform_auto_open', 'false');
    expect(platformLanding()).toBe('picker');
  });

  it('ignores a last platform the admin no longer has', () => {
    store({ ...rideOnly, platforms: [{ key: 'lfeen', name: '', description: '' }], defaultPlatform: 'lfeen' });
    localStorage.setItem('d3_last_platform', 'ride');
    expect(platformLanding()).toBe('lfeen');
  });

  it('drops platforms it does not know and fixes a missing default', () => {
    store({ platforms: [{ key: 'flights' }, { key: 'ride' }], defaultPlatform: 'flights', showPicker: true });
    expect(storedPlatforms()).toEqual({
      platforms: [{ key: 'ride' } as never],
      defaultPlatform: 'ride',
      showPicker: false,
    });
  });

  describe('Ride offered locally only against an older server (TAS-3541 → TAS-3677)', () => {
    const oldSidebar = [{ key: 'bookings', order: 1, children: [] }];
    const newSidebar = [{ key: 'bookings', order: 1, platform: 'lfeen' }];

    it('recognises a server that tags its sidebar with platforms', () => {
      expect(serverSendsPlatforms(oldSidebar)).toBeFalse();
      expect(serverSendsPlatforms([])).toBeFalse();
      expect(serverSendsPlatforms(null)).toBeFalse();
      expect(serverSendsPlatforms(newSidebar)).toBeTrue();
      expect(serverSendsPlatforms([{ key: 'x', group: { key: 'g', platform: 'ride' } }])).toBeTrue();
      expect(serverSendsPlatforms([{ key: 'x', children: [{ key: 'y', platform: 'shared' }] }])).toBeTrue();
    });

    it('older server without Ride: still offers Ride on the test site (as before)', () => {
      expect(rideAddedLocally(['lfeen'], oldSidebar)).toBeTrue();
    });

    it('new server without Ride for this admin: Ride is not added (permissions decide)', () => {
      expect(rideAddedLocally(['lfeen'], newSidebar)).toBeFalse();
    });

    it('never adds Ride twice, nor with the ride flag off', () => {
      expect(rideAddedLocally(['lfeen', 'ride'], oldSidebar)).toBeFalse();
      PAGE_FLAGS['ride'] = false;
      expect(rideAddedLocally(['lfeen'], oldSidebar)).toBeFalse();
    });
  });

  it('reads the platform from the URL', () => {
    expect(platformOfUrl('/ar/d3/ride/trips')).toBe('ride');
    expect(platformOfUrl('/en/d3/ride')).toBe('ride');
    expect(platformOfUrl('/ar/d3/rides-report')).toBe('lfeen');
    expect(platformOfUrl('/ar/d3/buildings')).toBe('lfeen');
  });
});
