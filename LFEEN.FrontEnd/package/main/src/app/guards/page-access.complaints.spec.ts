import { COMPLAINT_PERMISSION_PREFIXES, PAGE_ACCESS, canAccessPage, canWriteModule } from './page-access';

// BUG-4242: any permission of the tickets family opens the complaints page.
describe('complaints page access (BUG-4242)', () => {
  const open = (permissions: string[], sidebar: any[] = []) =>
    canAccessPage(PAGE_ACCESS.complaints, permissions, sidebar);

  it('opens for each tickets module on its own', () => {
    expect(open(['ClientTickets.View'])).toBeTrue();
    expect(open(['MerchantTickets.View'])).toBeTrue();
    expect(open(['TicketsOverview.View'])).toBeTrue();
    expect(open(['Complaints.View'])).toBeTrue();
  });

  it('still opens through the sidebar item and the older permission names', () => {
    expect(open([], [{ key: 'complaints' }])).toBeTrue();
    expect(open(['HostTickets.View'])).toBeTrue();
    expect(open(['Tickets.View'])).toBeTrue();
  });

  it('stays closed for unrelated or no permissions', () => {
    expect(open([])).toBeFalse();
    expect(open(['Bookings.View', 'Wallet.View'])).toBeFalse();
  });

  it('a MerchantTickets write permission shows the manage actions; view-only ones do not', () => {
    expect(canWriteModule(['MerchantTickets.Reply'], COMPLAINT_PERMISSION_PREFIXES)).toBeTrue();
    expect(canWriteModule(['MerchantTickets.View', 'TicketsOverview.View'], COMPLAINT_PERMISSION_PREFIXES)).toBeFalse();
  });
});
