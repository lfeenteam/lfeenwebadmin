import {
  DEMO_LEADS_MANAGE_PERMISSION,
  DEMO_LEADS_VIEW_PERMISSION,
  canManageDemoLeads,
  canOpenDemoSignupLinks,
  canViewDemoLeads
} from './page-access';

// TAS-4104: the demo-requests tabs and routes follow the API — DemoLeads.View / DemoLeads.Manage.
describe('canViewDemoLeads / canManageDemoLeads (TAS-4104)', () => {
  it('nobody sees them today: DemoAccounts.* alone is not enough', () => {
    expect(canViewDemoLeads(['DemoAccounts.View', 'DemoAccounts.Manage'])).toBeFalse();
    expect(canManageDemoLeads(['DemoAccounts.View', 'DemoAccounts.Manage'])).toBeFalse();
  });

  it('DemoLeads.View opens the screens but does not manage', () => {
    expect(canViewDemoLeads(['DemoLeads.View'])).toBeTrue();
    expect(canManageDemoLeads(['DemoLeads.View'])).toBeFalse();
  });

  it('DemoLeads.Manage manages and reads', () => {
    expect(canManageDemoLeads(['DemoLeads.Manage'])).toBeTrue();
    expect(canViewDemoLeads(['DemoLeads.Manage'])).toBeTrue();
  });

  it('matches case-insensitively, and look-alikes do not count', () => {
    expect(canViewDemoLeads(['demoleads.view'])).toBeTrue();
    expect(canManageDemoLeads(['DEMOLEADS.MANAGE'])).toBeTrue();
    expect(canViewDemoLeads(['DemoLeadsX.View', 'DemoLead.View'])).toBeFalse();
  });

  it('empty sessions get nothing', () => {
    expect(canViewDemoLeads([])).toBeFalse();
    expect(canViewDemoLeads(null)).toBeFalse();
    expect(canManageDemoLeads(undefined)).toBeFalse();
  });

  it('does not change the demo links rule', () => {
    expect(canOpenDemoSignupLinks(['DemoLeads.Manage'])).toBeFalse();
  });

  it('uses the permission names proposed in the guide', () => {
    expect(DEMO_LEADS_VIEW_PERMISSION).toBe('demoleads.view');
    expect(DEMO_LEADS_MANAGE_PERMISSION).toBe('demoleads.manage');
  });
});
