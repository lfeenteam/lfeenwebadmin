import {
  ADDITIONAL_CONDITIONS_VIEW_PERMISSION,
  PAGE_ACCESS,
  canAccessPage,
  canReadConditionsScope,
  readableConditionScopes,
} from './page-access';

// BUG-4163: each level's list accepts its own X.View or AdditionalConditions.View.
describe('additional conditions levels (BUG-4163)', () => {
  it('Properties.View alone reads the buildings level only', () => {
    expect(readableConditionScopes(['Properties.View'])).toEqual(['property']);
  });

  it('AdditionalConditions.View alone reads all three levels', () => {
    expect(readableConditionScopes(['AdditionalConditions.View'])).toEqual(['account', 'property', 'unit']);
  });

  it('AdditionalConditions.View with one level view still reads all three', () => {
    expect(readableConditionScopes(['AdditionalConditions.View', 'Properties.View'])).toEqual(['account', 'property', 'unit']);
  });

  it('CS Agent (Accounts/Properties/Units .View + .Review) reads all three', () => {
    const csAgent = ['Accounts.View', 'Accounts.Review', 'Properties.View', 'Properties.Review', 'Units.View', 'Units.Review'];
    expect(readableConditionScopes(csAgent)).toEqual(['account', 'property', 'unit']);
  });

  it('keeps the display order account → property → unit', () => {
    expect(readableConditionScopes(['Units.View', 'Accounts.View'])).toEqual(['account', 'unit']);
  });

  it('other module permissions (Review, Ban…) do not list conditions', () => {
    expect(readableConditionScopes(['Accounts.Review'])).toEqual([]);
    expect(readableConditionScopes(['Units.Ban', 'Properties.Review'])).toEqual([]);
    expect(canReadConditionsScope(['Units.Ban'], 'unit')).toBeFalse();
  });

  it('look-alike names do not count', () => {
    expect(readableConditionScopes(['AdditionalConditions.Viewer', 'Properties.ViewAll', 'Buildings.View'])).toEqual([]);
  });

  it('matches case-insensitively', () => {
    expect(readableConditionScopes(['additionalconditions.view'])).toEqual(['account', 'property', 'unit']);
    expect(canReadConditionsScope(['UNITS.VIEW'], 'unit')).toBeTrue();
  });

  it('empty sessions read nothing', () => {
    expect(readableConditionScopes([])).toEqual([]);
    expect(readableConditionScopes(null)).toEqual([]);
    expect(readableConditionScopes(undefined)).toEqual([]);
  });

  it('is the API permission name', () => {
    expect(ADDITIONAL_CONDITIONS_VIEW_PERMISSION).toBe('additionalconditions.view');
  });

  // Unchanged: the page itself still opens for the sidebar item or any of the four modules.
  it('route access is unchanged', () => {
    const rule = PAGE_ACCESS.additionalConditions;
    expect(canAccessPage(rule, ['AdditionalConditions.View'], [])).toBeTrue();
    expect(canAccessPage(rule, ['Properties.View'], [])).toBeTrue();
    expect(canAccessPage(rule, [], [{ key: 'additional-conditions' } as any])).toBeTrue();
    expect(canAccessPage(rule, ['Bookings.View'], [])).toBeFalse();
  });
});
