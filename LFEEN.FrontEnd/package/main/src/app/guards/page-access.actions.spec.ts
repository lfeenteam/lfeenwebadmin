import {
  ADD_ROLE_PERMISSIONS, BOOKING_CANCEL_PERMISSION, COMPLAINTS_MANAGE_PERMISSION, REVIEW_PERMISSION,
  canToggleActive, canWriteModule, hasAllPermissions, hasPermission, moduleActions,
} from './page-access';

describe('exact action permissions (BUG-4116)', () => {
  it('Departments: Activate alone shows no add / edit / delete', () => {
    const a = moduleActions(['Departments.View', 'Departments.Activate'], 'departments');
    expect(a).toEqual({ create: false, update: false, delete: false, activate: true, deactivate: false });
    expect(canToggleActive(a, false)).toBeTrue();
    expect(canToggleActive(a, true)).toBeFalse();
  });

  it('review needs <module>.Review, not another write permission', () => {
    expect(hasPermission(['Units.View', 'Units.Ban'], REVIEW_PERMISSION.unit)).toBeFalse();
    expect(hasPermission(['Units.View', 'Units.Review'], REVIEW_PERMISSION.unit)).toBeTrue();
    expect(hasPermission(['Properties.View', 'Properties.Ban'], REVIEW_PERMISSION.property)).toBeFalse();
    expect(hasPermission(['Properties.Review'], REVIEW_PERMISSION.property)).toBeTrue();
    expect(hasPermission(['Accounts.View', 'Accounts.ReleasePayouts', 'Accounts.Sanction'], REVIEW_PERMISSION.account)).toBeFalse();
    expect(hasPermission(['Accounts.Review'], REVIEW_PERMISSION.account)).toBeTrue();
  });

  it('bookings: change-unit is Update, cancel is Cancel', () => {
    const cancelOnly = ['Bookings.View', 'Bookings.Cancel'];
    expect(moduleActions(cancelOnly, 'bookings').update).toBeFalse();
    expect(hasPermission(cancelOnly, BOOKING_CANCEL_PERMISSION)).toBeTrue();
    const updateOnly = ['Bookings.View', 'Bookings.Update'];
    expect(moduleActions(updateOnly, 'bookings').update).toBeTrue();
    expect(hasPermission(updateOnly, BOOKING_CANCEL_PERMISSION)).toBeFalse();
    // CancelFullRefund is its own permission, not Cancel
    expect(hasPermission(['Bookings.CancelFullRefund'], BOOKING_CANCEL_PERMISSION)).toBeFalse();
  });

  it('managing a complaint against an employee needs Complaints.Manage (BUG-4119)', () => {
    expect(hasPermission(['Complaints.View', 'Complaints.Manage'], COMPLAINTS_MANAGE_PERMISSION)).toBeTrue();
    expect(hasPermission(['Complaints.View'], COMPLAINTS_MANAGE_PERMISSION)).toBeFalse();
    // Ticket write permissions open the complaints page but not these actions
    expect(hasPermission(['ClientTickets.Reply', 'MerchantTickets.Assign'], COMPLAINTS_MANAGE_PERMISSION)).toBeFalse();
  });

  it('adding a role needs Roles.Create alone (BUG-4286: role + permissions in one request)', () => {
    expect(hasAllPermissions(['Roles.Create'], ADD_ROLE_PERMISSIONS)).toBeTrue();
    expect(hasAllPermissions(['Roles.Update'], ADD_ROLE_PERMISSIONS)).toBeFalse();
    expect(hasAllPermissions(['roles.create', 'ROLES.UPDATE'], ADD_ROLE_PERMISSIONS)).toBeTrue();
    expect(hasAllPermissions(null, ADD_ROLE_PERMISSIONS)).toBeFalse();
  });

  it('Roles.Delete alone allows delete only', () => {
    expect(moduleActions(['Roles.View', 'Roles.Delete'], 'roles'))
      .toEqual({ create: false, update: false, delete: true, activate: false, deactivate: false });
  });
});

describe('moduleActions (BUG-4090)', () => {
  it('one write permission no longer unlocks the others', () => {
    const a = moduleActions(['PlatformOffers.View', 'PlatformOffers.Activate'], 'platformoffers');
    expect(a).toEqual({ create: false, update: false, delete: false, activate: true, deactivate: false });
    // The old prefix check would have shown every action for the same session.
    expect(canWriteModule(['PlatformOffers.View', 'PlatformOffers.Activate'], ['platformoffers', 'offers'])).toBeTrue();
  });

  it('matches the API names case-insensitively', () => {
    const a = moduleActions(['clientfaq.create', 'CLIENTFAQ.DELETE'], 'ClientFaq');
    expect(a.create).toBeTrue();
    expect(a.delete).toBeTrue();
    expect(a.update).toBeFalse();
  });

  it('view-only and empty sessions get nothing', () => {
    const none = { create: false, update: false, delete: false, activate: false, deactivate: false };
    expect(moduleActions(['ClientFaq.View'], 'clientfaq')).toEqual(none);
    expect(moduleActions(null, 'clientfaq')).toEqual(none);
  });

  it('does not take another module with the same start', () => {
    expect(moduleActions(['PlatformOffersX.Create'], 'platformoffers').create).toBeFalse();
  });

  it('full permissions unlock every action', () => {
    const all = ['Create', 'Update', 'Delete', 'Activate', 'Deactivate'].map(x => `PlatformOffers.${x}`);
    expect(moduleActions(all, 'platformoffers')).toEqual({ create: true, update: true, delete: true, activate: true, deactivate: true });
  });
});

describe('canToggleActive (BUG-4090)', () => {
  const onlyActivate = moduleActions(['PlatformOffers.Activate'], 'platformoffers');
  const onlyDeactivate = moduleActions(['PlatformOffers.Deactivate'], 'platformoffers');

  it('an inactive item needs Activate', () => {
    expect(canToggleActive(onlyActivate, false)).toBeTrue();
    expect(canToggleActive(onlyDeactivate, false)).toBeFalse();
  });

  it('an active item needs Deactivate', () => {
    expect(canToggleActive(onlyDeactivate, true)).toBeTrue();
    expect(canToggleActive(onlyActivate, true)).toBeFalse();
  });
});
