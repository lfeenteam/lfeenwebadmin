import { NavItem, withRideFinance, withRideMoney, withRidePaymentDeclarations, withRidePayments } from './sidebar.service';

describe('withRidePaymentDeclarations (TAS-3739)', () => {
  const pricingGroup = { key: 'ride-pricing', title: 'التسعير', order: 30, platform: 'ride' as const };
  const supportGroup = { key: 'ride-support', title: 'الدعم', order: 50, platform: 'ride' as const };
  const ride = (key: string, link: string, group: NavItem['group'] = pricingGroup): NavItem =>
    ({ id: key, key, title: key, link, group, platform: 'ride' });
  const base = (): NavItem[] => [
    ride('ride-dashboard', '/d3/ride/dashboard', null),
    ride('ride-pricing', '/d3/ride/pricing'),
    ride('ride-support', '/d3/ride/support', supportGroup),
    { id: 'l1', key: 'bookings', title: 'الحجوزات', link: '/d3/bookings', group: null, platform: 'lfeen' },
  ];
  const withFinance = () => withRidePayments(withRideMoney(withRideFinance(base(), true, 'ar'), true), true);

  it('sits right after the electronic payments, in their section', () => {
    const items = withRidePaymentDeclarations(withFinance(), true);
    expect(items.map((i) => i.key)).toEqual([
      'ride-dashboard', 'ride-pricing', 'ride-finance', 'ride-financial-reports', 'ride-money', 'ride-payments',
      'ride-payment-declarations', 'ride-reconciliation', 'ride-support', 'bookings',
    ]);
    const added = items[6];
    expect(added).toEqual(jasmine.objectContaining({
      link: '/d3/ride/payment-declarations', translationKey: 'd3.ride.nav.pages.payment-declarations', icon: 'receipt-2', platform: 'ride',
    }));
    expect(added.group).toBe(items[5].group);
  });

  it('without the finance entries (no RideFinance.View) it joins the support section', () => {
    const items = withRidePaymentDeclarations(base(), true);
    expect(items.map((i) => i.key)).toEqual(['ride-dashboard', 'ride-pricing', 'ride-support', 'ride-payment-declarations', 'bookings']);
    expect(items[3].group).toBe(supportGroup);
  });

  it('adds nothing without RideSupport.View, without Ride, or once the payload sends it', () => {
    const items = base();
    expect(withRidePaymentDeclarations(items, false)).toBe(items);
    const lfeenOnly = items.filter((i) => i.platform !== 'ride');
    expect(withRidePaymentDeclarations(lfeenOnly, true)).toBe(lfeenOnly);
    const sent = [...items, ride('ride-payment-declarations', '/d3/ride/payment-declarations')];
    expect(withRidePaymentDeclarations(sent, true)).toBe(sent);
  });
});
