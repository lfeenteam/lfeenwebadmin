import { canToggleActive, canWriteModule, moduleActions } from './page-access';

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
