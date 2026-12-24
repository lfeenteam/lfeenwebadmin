import { NavItem, withRideFinance } from './sidebar.service';

describe('withRideFinance (TAS-3724)', () => {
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

  it('adds the overview and the reports after commission, in their own «المالية» section', () => {
    const items = withRideFinance(base(), true, 'ar');
    expect(items.map((i) => i.key)).toEqual([
      'ride-dashboard', 'ride-pricing', 'ride-commission', 'ride-finance', 'ride-financial-reports', 'ride-support', 'bookings',
    ]);
    const finance = items[3];
    expect(finance).toEqual(jasmine.objectContaining({
      link: '/d3/ride/finance', translationKey: 'd3.ride.nav.pages.finance', title: '', platform: 'ride',
    }));
    expect(finance.group).toEqual({ key: 'ride-finance', title: 'المالية', order: 30.5, platform: 'ride' });
    expect(items[4].link).toBe('/d3/ride/financial-reports');
    expect(items[4].group).toBe(finance.group);
  });

  it('names the section in English for an English admin', () => {
    expect(withRideFinance(base(), true, 'en')[3].group?.title).toBe('Finance');
  });

  it('changes nothing without RideFinance.View', () => {
    const items = base();
    expect(withRideFinance(items, false, 'ar')).toBe(items);
  });

  it('changes nothing when Ride is not shown (no Ride entries)', () => {
    const items = base().filter((i) => i.platform !== 'ride');
    expect(withRideFinance(items, true, 'ar')).toBe(items);
  });

  it('keeps a finance entry the payload sends and adds only the missing reports beside it', () => {
    const financeGroup = { key: 'srv-finance', title: 'المالية', order: 40, platform: 'ride' as const };
    const items = [...base(), ride('ride-finance', '/d3/ride/finance', financeGroup)];
    const out = withRideFinance(items, true, 'ar');
    expect(out.filter((i) => i.key === 'ride-finance').length).toBe(1);
    const reports = out[out.length - 1];
    expect(reports.key).toBe('ride-financial-reports');
    expect(reports.group).toBe(financeGroup);
  });

  it('adds nothing once the payload sends both entries', () => {
    const items = [...base(), ride('ride-finance', '/d3/ride/finance'), ride('ride-financial-reports', '/d3/ride/financial-reports')];
    expect(withRideFinance(items, true, 'ar')).toBe(items);
  });

  it('works in a flat (ungrouped) menu', () => {
    const flat = base().map((i) => ({ ...i, group: null }));
    const out = withRideFinance(flat, true, 'ar');
    expect(out[3].key).toBe('ride-finance');
    expect(out[3].group).toBeNull();
  });
});
