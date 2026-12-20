import { DEMO_SIGNUP_LINKS_PERMISSION, canOpenDemoSignupLinks } from './page-access';

// BUG-4157: the demo links tab, routes and buttons follow the API — DemoSignupLinks.Manage only.
describe('canOpenDemoSignupLinks (BUG-4157)', () => {
  it('DemoAccounts.Manage + View (e.g. CS Agent) is not enough', () => {
    expect(canOpenDemoSignupLinks(['DemoAccounts.Manage', 'DemoAccounts.View'])).toBeFalse();
  });

  it('DemoAccounts.View alone is not enough', () => {
    expect(canOpenDemoSignupLinks(['DemoAccounts.View'])).toBeFalse();
  });

  it('DemoSignupLinks.Manage opens it, with or without DemoAccounts.*', () => {
    expect(canOpenDemoSignupLinks(['DemoSignupLinks.Manage'])).toBeTrue();
    expect(canOpenDemoSignupLinks(['DemoAccounts.View', 'DemoSignupLinks.Manage'])).toBeTrue();
    expect(canOpenDemoSignupLinks(['DemoAccounts.Manage', 'DemoAccounts.View', 'DemoSignupLinks.Manage'])).toBeTrue();
  });

  it('matches case-insensitively', () => {
    expect(canOpenDemoSignupLinks(['demosignuplinks.manage'])).toBeTrue();
    expect(canOpenDemoSignupLinks(['DEMOSIGNUPLINKS.MANAGE'])).toBeTrue();
  });

  it('another DemoSignupLinks.* or a look-alike name does not count', () => {
    expect(canOpenDemoSignupLinks(['DemoSignupLinks.View'])).toBeFalse();
    expect(canOpenDemoSignupLinks(['DemoSignupLinksX.Manage'])).toBeFalse();
  });

  it('empty sessions get nothing', () => {
    expect(canOpenDemoSignupLinks([])).toBeFalse();
    expect(canOpenDemoSignupLinks(null)).toBeFalse();
    expect(canOpenDemoSignupLinks(undefined)).toBeFalse();
  });

  it('is the API permission name', () => {
    expect(DEMO_SIGNUP_LINKS_PERMISSION).toBe('demosignuplinks.manage');
  });
});
