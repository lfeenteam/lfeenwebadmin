import { NavItem, withRideLaunchFeatures } from './sidebar.service';

describe('withRideLaunchFeatures (TAS-3726)', () => {
  const group = { key: 'ride-pricing', title: 'التسعير', order: 3, platform: 'ride' as const };
  const zones: NavItem = { id: '9', key: 'ride-zones', title: 'المناطق والفئات', icon: 'world', link: '/d3/ride/zones', group, platform: 'ride' };
  const pricing: NavItem = { id: '7', key: 'ride-pricing', title: 'التسعير', icon: 'percentage', link: '/d3/ride/pricing', group, platform: 'ride' };

  it('adds «إدارة الإطلاق والميزات» right after the zones, in their section', () => {
    const out = withRideLaunchFeatures([zones, pricing]);
    expect(out.map((i) => i.key)).toEqual(['ride-zones', 'ride-launch-features', 'ride-pricing']);
    expect(out[1]).toEqual(jasmine.objectContaining({
      id: '9:launch-features', title: '', translationKey: 'd3.ride.nav.pages.launch-features',
      link: '/d3/ride/launch-features', group, platform: 'ride',
    }));
  });

  it('adds nothing without a zones entry (no RideZones.View) or once the payload sends its own', () => {
    expect(withRideLaunchFeatures([pricing])).toEqual([pricing]);
    const own: NavItem = { ...zones, key: 'ride-launch-features', link: '/d3/ride/launch-features' };
    expect(withRideLaunchFeatures([zones, own])).toEqual([zones, own]);
  });

  it('leaves the zones entry itself untouched', () => {
    const before = { ...zones };
    withRideLaunchFeatures([zones]);
    expect(zones).toEqual(before);
  });
});
