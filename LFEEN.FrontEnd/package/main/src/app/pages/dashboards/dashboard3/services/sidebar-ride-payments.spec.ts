import { NavItem, withRideFinance, withRideMoney, withRidePayments } from './sidebar.service';

describe('withRidePayments (TAS-3725)', () => {
  const pricingGroup = { key: 'ride-pricing', title: 'التسعير', order: 30, platform: 'ride' as const };
  const ride = (key: string, link: string, group: NavItem['group'] = pricingGroup): NavItem =>
    ({ id: key, key, title: key, link, group, platform: 'ride' });
  const base = (): NavItem[] => [
    ride('ride-dashboard', '/d3/ride/dashboard', null),
    ride('ride-pricing', '/d3/ride/pricing'),
    ride('ride-support', '/d3/ride/support', { key: 'ride-support', title: 'الدعم', order: 50, platform: 'ride' }),
    { id: 'l1', key: 'bookings', title: 'الحجوزات', link: '/d3/bookings', group: null, platform: 'lfeen' },
  ];

  it('adds the payments and the reconciliation right after the money box, in its section', () => {
    const items = withRidePayments(withRideMoney(withRideFinance(base(), true, 'ar'), true), true);
    expect(items.map((i) => i.key)).toEqual([
      'ride-dashboard', 'ride-pricing', 'ride-finance', 'ride-financial-reports', 'ride-money', 'ride-payments', 'ride-reconciliation',
      'ride-support', 'bookings',
    ]);
    const money = items[4];
    expect(items[5]).toEqual(jasmine.objectContaining({ link: '/d3/ride/payments', translationKey: 'd3.ride.payments.nav.list', icon: 'credit-card' }));
    expect(items[6]).toEqual(jasmine.objectContaining({ link: '/d3/ride/reconciliation', translationKey: 'd3.ride.payments.nav.reconciliation', icon: 'scale' }));
    expect(items[5].group).toBe(money.group);
    expect(items[6].group).toBe(money.group);
  });

  it('adds nothing without RideFinance.View or without Ride', () => {
    const items = base();
    expect(withRidePayments(items, false)).toBe(items);
    const lfeenOnly = items.filter((i) => i.platform !== 'ride');
    expect(withRidePayments(lfeenOnly, true)).toBe(lfeenOnly);
  });

  it('keeps an entry the payload already sends and adds only the missing one beside it', () => {
    const sent = [...base(), ride('ride-payments', '/d3/ride/payments')];
    const items = withRidePayments(sent, true);
    expect(items.filter((i) => i.key === 'ride-payments').length).toBe(1);
    expect(items.map((i) => i.key).slice(-2)).toEqual(['ride-payments', 'ride-reconciliation']);
    const both = [...sent, ride('ride-reconciliation', '/d3/ride/reconciliation')];
    expect(withRidePayments(both, true)).toBe(both);
  });
});
