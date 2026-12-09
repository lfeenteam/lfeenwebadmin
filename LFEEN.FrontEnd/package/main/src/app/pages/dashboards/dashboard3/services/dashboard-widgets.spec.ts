import { DASHBOARD_PERMISSIONS, DASHBOARD_WIDGETS, DashboardWidget, visibleWidgets, withheldWidgets } from './dashboard-widgets';
import { DashboardSummary } from '../pages-d3/ceo-page/interfaces/dashboard.model';
import { SidebarItem } from '../interfaces/login.model';

// Real backend names (TAS-2508), as GET /api/permissions returns them.
const DASH = 'Dashboard.View';
const FIN = 'Dashboard.ViewFinance';
const BOOK = 'Dashboard.ViewBookings';
const HOST = 'Dashboard.ViewMerchants';
const GUEST = 'Dashboard.ViewGuests';
const ALL = [DASH, FIN, BOOK, HOST, GUEST];

const ids = (ws: DashboardWidget[]) => ws.map(w => w.id);
const shownFor = (permissions: string[]) => ids(visibleWidgets(DASHBOARD_WIDGETS, permissions, null));
const dashboardSidebar: SidebarItem[] = [
  { id: '1', key: 'dashboard', icon: null, route: '/d3/ceo', requiredPermission: DASH, entityId: null, order: 0, children: [] },
];

describe('DASHBOARD_PERMISSIONS', () => {
  it('uses the exact backend names', () => {
    expect(DASHBOARD_PERMISSIONS).toEqual({ finance: FIN, bookings: BOOK, merchants: HOST, guests: GUEST });
  });
});

describe('visibleWidgets (dashboard permission mapping)', () => {
  it('an admin holding every statistic permission sees every widget, in section/priority order (unchanged)', () => {
    const shown = shownFor(ALL);
    expect(shown.length).toBe(DASHBOARD_WIDGETS.length);
    expect(shown.slice(0, 4)).toEqual(['revenue', 'completedBookings', 'averageBookingValue', 'cancellationRate']);
    expect(shown.slice(-3)).toEqual(['revenueSources', 'hostGuestComparison', 'topCities']);
  });

  it('grants dashboard access through the server sidebar payload as well', () => {
    expect(visibleWidgets(DASHBOARD_WIDGETS, [FIN, BOOK, HOST, GUEST], dashboardSidebar).length).toBe(DASHBOARD_WIDGETS.length);
  });

  it('shows nothing without dashboard access, whatever else the admin holds', () => {
    expect(visibleWidgets(DASHBOARD_WIDGETS, ['Bookings.View', 'Settlements.View'], [])).toEqual([]);
    expect(visibleWidgets(DASHBOARD_WIDGETS, null, null)).toEqual([]);
  });

  it('financial only: revenue widgets, nothing about bookings, hosts or guests', () => {
    expect(shownFor([DASH, FIN])).toEqual(['revenue', 'averageBookingValue', 'executiveInsights', 'revenueSources']);
  });

  it('bookings only: no financial figure leaks in, and growth/top cities are requested', () => {
    const shown = shownFor([DASH, BOOK]);
    expect(shown).toEqual(['completedBookings', 'cancellationRate', 'growthChart', 'executiveInsights', 'occupancyForecast', 'topCities']);
    expect(shown).not.toContain('revenue');
    expect(shown).not.toContain('revenueSources');
  });

  it('without bookings permission, /growth, /top-cities and /forecast widgets are never shown (nor requested)', () => {
    const shown = shownFor([DASH, FIN, HOST, GUEST]);
    expect(shown).not.toContain('growthChart');
    expect(shown).not.toContain('topCities');
    expect(shown).not.toContain('occupancyForecast');
  });

  it('the occupancy forecast (TAS-3223) sits after the analytics row, before the app sections', () => {
    const shown = shownFor(ALL);
    expect(shown.indexOf('occupancyForecast')).toBe(shown.indexOf('executiveInsights') + 1);
    expect(shown.indexOf('occupancyForecast')).toBeLessThan(shown.indexOf('activeHosts'));
  });

  it('a 403 on /forecast hides only the forecast', () => {
    const shown = ids(visibleWidgets(DASHBOARD_WIDGETS, ALL, null, new Set(['forecast'])));
    expect(shown).not.toContain('occupancyForecast');
    expect(shown).toContain('topCities');
    expect(shown.length).toBe(DASHBOARD_WIDGETS.length - 1);
  });

  it('hosts only / guests only keep their own section, without the comparison', () => {
    expect(shownFor([DASH, HOST])).toEqual(['executiveInsights', 'activeHosts', 'listedUnits', 'occupancyRate', 'hostRetention']);
    expect(shownFor([DASH, GUEST])).toEqual(['executiveInsights', 'registeredGuests', 'returningGuests', 'appDownloads', 'guestAppRating']);
  });

  it('the host-vs-guest comparison needs both hosts AND guests', () => {
    expect(shownFor([DASH, HOST, GUEST])).toContain('hostGuestComparison');
  });

  it('mixed permissions union the widgets', () => {
    const shown = shownFor([DASH, BOOK, GUEST]);
    expect(shown).toContain('completedBookings');
    expect(shown).toContain('registeredGuests');
    expect(shown).not.toContain('activeHosts');
    expect(shown).not.toContain('revenue');
    expect(shown).not.toContain('hostGuestComparison');
  });

  it('dashboard access without any statistic permission: only the server-scoped insights panel', () => {
    expect(shownFor([DASH])).toEqual(['executiveInsights']);
  });

  it('a revoked permission drops its widgets on the next evaluation', () => {
    expect(shownFor([DASH, FIN, BOOK])).toContain('revenue');
    expect(shownFor([DASH, BOOK])).not.toContain('revenue');
  });

  it('an endpoint that answered 403 hides every widget it feeds', () => {
    const shown = ids(visibleWidgets(DASHBOARD_WIDGETS, ALL, null, new Set(['summary'])));
    expect(shown).toEqual(['growthChart', 'executiveInsights', 'occupancyForecast', 'topCities']);
    expect(ids(visibleWidgets(DASHBOARD_WIDGETS, [DASH], null, new Set(['insights'])))).toEqual([]);
  });

  it('matches permission names case-insensitively, like the rest of the app', () => {
    expect(shownFor(['dashboard.view', FIN.toUpperCase()])).toContain('revenue');
    expect(shownFor(['dashboard.view', HOST.toLowerCase(), GUEST.toUpperCase()])).toContain('hostGuestComparison');
  });
});

describe('withheldWidgets (permission-scoped /summary, TAS-2508)', () => {
  const m = { value: 1, previousValue: 1, changePercentage: 0 };
  const full = {
    platform: { revenue: m, completedBookings: m, averageBookingValue: m,
      cancellationRate: { value: 1, previousValue: 1, changePercentagePoints: 0 } },
    guestApp: {}, merchantApp: {}, revenueSources: [],
  } as unknown as DashboardSummary;

  it('withholds nothing from a complete summary (today\'s response); an empty revenueSources is data', () => {
    expect(withheldWidgets(full)).toEqual([]);
  });

  it('financial fields null → revenue widgets hidden, bookings kept', () => {
    const s = { ...full, platform: { ...full.platform, revenue: null, averageBookingValue: null }, revenueSources: null };
    expect(withheldWidgets(s as DashboardSummary)).toEqual(['revenue', 'averageBookingValue', 'revenueSources']);
  });

  it('a group left out of the response counts as withheld, the same as null', () => {
    const { merchantApp, ...noHosts } = full;
    expect(withheldWidgets(noHosts as DashboardSummary))
      .toEqual(['activeHosts', 'listedUnits', 'occupancyRate', 'hostRetention', 'hostGuestComparison']);
  });

  it('guests withheld also hides the host-vs-guest comparison', () => {
    expect(withheldWidgets({ ...full, guestApp: null } as DashboardSummary))
      .toEqual(['registeredGuests', 'returningGuests', 'appDownloads', 'guestAppRating', 'hostGuestComparison']);
  });

  it('platform null hides all four KPIs', () => {
    expect(withheldWidgets({ ...full, platform: null } as DashboardSummary))
      .toEqual(['revenue', 'completedBookings', 'averageBookingValue', 'cancellationRate']);
  });
});
