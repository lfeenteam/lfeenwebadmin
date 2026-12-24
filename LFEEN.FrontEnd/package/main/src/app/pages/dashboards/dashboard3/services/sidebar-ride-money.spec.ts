import { NavItem, SidebarService, withRideFinance, withRideMoney, withRideTripFees } from './sidebar.service';

describe('Ride payload names (TAS-3709)', () => {
  // The mapping only calls itself (for children), so it runs without the service's dependencies.
  const map = (items: unknown[]): NavItem[] => {
    const fn = (SidebarService.prototype as any).mapSidebarToNavItems;
    return fn.call({ mapSidebarToNavItems: fn }, items);
  };
  const entry = (key: string, title: string) => ({ id: key, key, title, order: 1, platform: 'ride', group: null });

  it('names the payload ride-finance entry by its page (the overview), so it never reads like the money box', () => {
    const [finance, money] = map([entry('ride-finance', 'صندوق لفين رايد المالي'), entry('ride-money', 'صندوق لفين رايد المالي')]);
    expect(finance).toEqual(jasmine.objectContaining({ link: '/d3/ride/finance', title: '', translationKey: 'd3.ride.nav.pages.finance' }));
    expect(money).toEqual(jasmine.objectContaining({ link: '/d3/ride/money', title: 'صندوق لفين رايد المالي' }));
  });

  it('keeps the payload title of the other Ride entries', () => {
    expect(map([entry('ride-pricing', 'أسعار لفين رايد')])[0].title).toBe('أسعار لفين رايد');
  });
});

describe('withRideMoney / withRideTripFees (TAS-3709, TAS-3685)', () => {
  const pricingGroup = { key: 'ride-pricing', title: 'التسعير', order: 30, platform: 'ride' as const };
  const ride = (key: string, link: string, group: NavItem['group'] = pricingGroup): NavItem =>
    ({ id: key, key, title: key, link, group, platform: 'ride' });
  const base = (): NavItem[] => [
    ride('ride-dashboard', '/d3/ride/dashboard', null),
    ride('ride-pricing', '/d3/ride/pricing'),
    ride('ride-commission', '/d3/ride/pricing/commission'),
    ride('ride-support', '/d3/ride/support', { key: 'ride-support', title: 'الدعم', order: 50, platform: 'ride' }),
    { id: 'l1', key: 'bookings', title: 'الحجوزات', link: '/d3/bookings', group: null, platform: 'lfeen' },
  ];

  it('adds the money box right after the finance entries, in their section', () => {
    const items = withRideMoney(withRideFinance(base(), true, 'ar'), true);
    expect(items.map((i) => i.key)).toEqual([
      'ride-dashboard', 'ride-pricing', 'ride-commission', 'ride-finance', 'ride-financial-reports', 'ride-money', 'ride-support', 'bookings',
    ]);
    const money = items[5];
    expect(money).toEqual(jasmine.objectContaining({ link: '/d3/ride/money', translationKey: 'd3.ride.nav.pages.money', platform: 'ride' }));
    expect(money.group).toBe(items[4].group);
  });

  it('adds no money box without RideFinance.View, without Ride, or when the payload sends it', () => {
    const items = base();
    expect(withRideMoney(items, false)).toBe(items);
    const lfeenOnly = items.filter((i) => i.platform !== 'ride');
    expect(withRideMoney(lfeenOnly, true)).toBe(lfeenOnly);
    const sent = [...items, ride('ride-money', '/d3/ride/money')];
    expect(withRideMoney(sent, true)).toBe(sent);
  });

  it('adds the fee rules after commission in the pricing section, once', () => {
    const items = withRideTripFees(base());
    expect(items.map((i) => i.key).slice(1, 4)).toEqual(['ride-pricing', 'ride-commission', 'ride-trip-fees']);
    expect(items[3]).toEqual(jasmine.objectContaining({ link: '/d3/ride/pricing/trip-fees', translationKey: 'd3.ride.nav.pages.trip-fees' }));
    expect(items[3].group).toBe(pricingGroup);
    expect(withRideTripFees(items)).toBe(items);
  });

  it('adds no fee rules without a pricing entry (no RidePricing.View)', () => {
    const items = base().filter((i) => i.key !== 'ride-pricing' && i.key !== 'ride-commission');
    expect(withRideTripFees(items)).toBe(items);
  });
});
