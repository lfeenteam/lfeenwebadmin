import { SidebarComponent } from './sidebar.component';

/** TAS-3829: «طلبات الاعتماد» takes its count from RideApprovalsBadgeService; the rest is unchanged. */
describe('SidebarComponent ride approvals count (TAS-3829)', () => {
  const proto = SidebarComponent.prototype as any;
  const fake = (ride: number, server: Record<string, number>) => {
    const self: any = {
      rideApprovals: { count: () => ride },
      countsService: { count: (key: string) => server[key] ?? 0 },
    };
    self.itemCount = (item: unknown) => proto.itemCount.call(self, item);
    return self;
  };

  it('shows the pending sum on «طلبات الاعتماد» only', () => {
    const self = fake(4, {});
    expect(self.itemCount({ key: 'ride-drivers-approvals' })).toBe(4);
    expect(self.itemCount({ key: 'ride-drivers' })).toBe(0); // the captains entry has no count
  });

  it('no number while there is nothing pending (or no counts from the relay)', () => {
    expect(fake(0, {}).itemCount({ key: 'ride-drivers-approvals' })).toBe(0);
  });

  it('other entries keep the server counts', () => {
    const self = fake(4, { complaints: 2 });
    expect(self.itemCount({ key: 'complaints' })).toBe(2);
    expect(self.itemCount({ key: 'group', children: [{ key: 'complaints' }, { key: 'ride-drivers-approvals' }] })).toBe(6);
  });
});
