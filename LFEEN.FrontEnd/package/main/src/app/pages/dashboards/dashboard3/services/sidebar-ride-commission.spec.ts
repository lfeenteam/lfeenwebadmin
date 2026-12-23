import { withRideCommission } from './sidebar.service';

describe('withRideCommission (TAS-3687)', () => {
  const pricing = { id: '7', key: 'ride-pricing', title: 'التسعير والعمولة', icon: 'percentage', link: '/d3/ride/pricing', group: null, platform: 'ride' as const };

  it('adds «العمولة» right after the pricing entry, on its own path', () => {
    const [first, commission] = withRideCommission(pricing, false);
    expect(first).toBe(pricing);
    expect(commission).toEqual(jasmine.objectContaining({
      id: '7:commission', key: 'ride-commission', title: '', translationKey: 'd3.ride.nav.pages.commission',
      link: '/d3/ride/pricing/commission', platform: 'ride',
    }));
    // A longer link than pricing's, so the sidebar lights only one of them on each page.
    expect(commission.link!.startsWith(pricing.link + '/')).toBeTrue();
  });

  it('adds nothing once the payload sends its own entry', () => {
    expect(withRideCommission(pricing, true)).toEqual([pricing]);
  });
});
