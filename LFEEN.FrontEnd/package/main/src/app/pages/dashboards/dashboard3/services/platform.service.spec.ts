import { PAGE_FLAGS } from '../../../../config/page-flags';
import { platformLandingPath, platformOfUrl } from './platform.service';

describe('platform landing (Lfeen / Lfeen Ride)', () => {
  const originalFlag = PAGE_FLAGS['ride'];

  beforeEach(() => {
    localStorage.removeItem('d3_last_platform');
    localStorage.removeItem('d3_platform_auto_open');
  });

  afterEach(() => {
    PAGE_FLAGS['ride'] = originalFlag;
    localStorage.removeItem('d3_last_platform');
    localStorage.removeItem('d3_platform_auto_open');
  });

  it('keeps the usual admin landing while the ride flag is off', () => {
    PAGE_FLAGS['ride'] = false;
    localStorage.setItem('d3_last_platform', 'ride');
    expect(platformLandingPath()).toBeNull();
  });

  it('opens the picker the first time', () => {
    PAGE_FLAGS['ride'] = true;
    expect(platformLandingPath()).toBe('/d3/platforms');
  });

  it('opens the last platform used when auto-open is on', () => {
    PAGE_FLAGS['ride'] = true;
    localStorage.setItem('d3_last_platform', 'ride');
    expect(platformLandingPath()).toBe('/d3/ride');

    localStorage.setItem('d3_last_platform', 'lfeen');
    expect(platformLandingPath()).toBeNull();
  });

  it('opens the picker when the admin turned auto-open off', () => {
    PAGE_FLAGS['ride'] = true;
    localStorage.setItem('d3_last_platform', 'ride');
    localStorage.setItem('d3_platform_auto_open', 'false');
    expect(platformLandingPath()).toBe('/d3/platforms');
  });

  it('reads the platform from the URL', () => {
    expect(platformOfUrl('/ar/d3/ride/trips')).toBe('ride');
    expect(platformOfUrl('/en/d3/ride')).toBe('ride');
    expect(platformOfUrl('/ar/d3/rides-report')).toBe('lfeen');
    expect(platformOfUrl('/ar/d3/buildings')).toBe('lfeen');
  });
});
