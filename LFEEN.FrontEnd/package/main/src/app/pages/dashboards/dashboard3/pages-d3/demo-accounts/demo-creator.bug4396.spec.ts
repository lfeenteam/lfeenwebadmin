import { demoCreator } from './demo-accounts.util';

describe('demo accounts: who made the account (BUG-4396)', () => {
  it('plain admin name → name as is, no link chip', () => {
    expect(demoCreator({ createdByAdminName: 'Super Admin' })).toEqual({ name: 'Super Admin', fromLink: false });
  });

  it('old data " · demo link" → suffix removed, shown as from a link', () => {
    expect(demoCreator({ createdByAdminName: 'Super Admin · demo link' })).toEqual({ name: 'Super Admin', fromLink: true });
    expect(demoCreator({ createdByAdminName: 'AI Test Admin · demo link' })).toEqual({ name: 'AI Test Admin', fromLink: true });
  });

  it('older data " · sign-up link" → same', () => {
    expect(demoCreator({ createdByAdminName: 'Super Admin · sign-up link' })).toEqual({ name: 'Super Admin', fromLink: true });
  });

  it('server createdVia wins over the name', () => {
    expect(demoCreator({ createdByAdminName: 'Super Admin', createdVia: 'DemoLink' })).toEqual({ name: 'Super Admin', fromLink: true });
    expect(demoCreator({ createdByAdminName: 'Super Admin', createdVia: 'Admin' })).toEqual({ name: 'Super Admin', fromLink: false });
    // even with an old suffix still on the name, the suffix is never shown raw
    expect(demoCreator({ createdByAdminName: 'Super Admin · demo link', createdVia: 'Admin' })).toEqual({ name: 'Super Admin', fromLink: false });
  });

  it('unknown text after " · " is kept in the name (nothing is lost)', () => {
    expect(demoCreator({ createdByAdminName: 'Ali · Support' })).toEqual({ name: 'Ali · Support', fromLink: false });
  });

  it('missing name → empty name (the page shows "—")', () => {
    expect(demoCreator({ createdByAdminName: null })).toEqual({ name: '', fromLink: false });
    expect(demoCreator(null)).toEqual({ name: '', fromLink: false });
  });
});
