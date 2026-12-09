import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { LoginService } from './login/login.service';
import { PAGE_ACCESS, canAccessPage, hasPermission } from 'src/app/guards/page-access';
import { SidebarItem } from '../interfaces/login.model';
import { DashboardSummary } from '../pages-d3/ceo-page/interfaces/dashboard.model';

/**
 * Permission-aware widget registry for the executive dashboard (ceo-page).
 *
 * Every KPI, tile, chart and insight panel is declared here once, with the permission
 * that grants it, the endpoint that feeds it, its section and its display priority.
 * The page, the KPI cards and the panels all ask `DashboardAccessService` which widgets
 * are visible, so no template repeats permission conditions. A widget that isn't
 * visible is never rendered, so its component is never created and its data is never
 * requested.
 *
 * SECURITY: this is UX only — the admin API is the authority (TAS-2508). It sends every
 * /summary group the caller may not see as null, answers 403 on /growth and /top-cities
 * without Dashboard.ViewBookings, and drops finance/bookings insights the caller may not
 * see. Gating here only keeps the page from requesting or drawing what would be refused.
 */

/** Statistic permissions (children of Dashboard.View), as returned by GET /api/permissions. */
export const DASHBOARD_PERMISSIONS = {
  /** platform.revenue, platform.averageBookingValue, revenueSources. */
  finance: 'Dashboard.ViewFinance',
  /** platform.completedBookings, platform.cancellationRate, /growth, /top-cities, /forecast. */
  bookings: 'Dashboard.ViewBookings',
  /** summary.merchantApp. */
  merchants: 'Dashboard.ViewMerchants',
  /** summary.guestApp. */
  guests: 'Dashboard.ViewGuests',
} as const;

const { finance: FIN, bookings: BOOK, merchants: HOST, guests: GUEST } = DASHBOARD_PERMISSIONS;

/** The /api/dashboard endpoint a widget's data comes from. */
export type DashboardSource = 'summary' | 'growth' | 'insights' | 'topCities' | 'forecast';

export type DashboardSectionId = 'overview' | 'analytics' | 'outlook' | 'hosts' | 'guests' | 'details';

export type DashboardWidgetId =
  // Executive overview (summary.platform)
  | 'revenue' | 'completedBookings' | 'averageBookingValue' | 'cancellationRate'
  // Performance analytics + executive insights
  | 'growthChart' | 'executiveInsights'
  // Looking ahead: the platform's 90-day occupancy forecast (TAS-3223)
  | 'occupancyForecast'
  // Host app (summary.merchantApp)
  | 'activeHosts' | 'listedUnits' | 'occupancyRate' | 'hostRetention'
  // Guest app (summary.guestApp)
  | 'registeredGuests' | 'returningGuests' | 'appDownloads' | 'guestAppRating'
  // Detailed analytics
  | 'revenueSources' | 'hostGuestComparison' | 'topCities';

export interface DashboardWidget {
  id: DashboardWidgetId;
  section: DashboardSectionId;
  source: DashboardSource;
  /** Lower = shown first inside its section. */
  priority: number;
  /**
   * Exact backend permission names, any one of which grants this widget.
   * `null` = dashboard access alone grants it (the server scopes the data itself, e.g.
   * /insights filters by category). Use only names that exist on the server
   * (GET /api/permissions); never invent them here.
   */
  anyOf: string[] | null;
  /** Backend permission names that must ALL be held (on top of `anyOf`), for widgets fed by several groups. */
  allOf?: string[];
}

export const DASHBOARD_WIDGETS: readonly DashboardWidget[] = [
  { id: 'revenue',             section: 'overview',  source: 'summary',   priority: 10, anyOf: [FIN] },
  { id: 'completedBookings',   section: 'overview',  source: 'summary',   priority: 20, anyOf: [BOOK] },
  { id: 'averageBookingValue', section: 'overview',  source: 'summary',   priority: 30, anyOf: [FIN] },
  { id: 'cancellationRate',    section: 'overview',  source: 'summary',   priority: 40, anyOf: [BOOK] },

  { id: 'growthChart',         section: 'analytics', source: 'growth',    priority: 10, anyOf: [BOOK] },
  // The server drops the finance/bookings insights the admin may not see; the rest only need Dashboard.View.
  { id: 'executiveInsights',   section: 'analytics', source: 'insights',  priority: 20, anyOf: null },

  // The admin API relays /forecast behind Dashboard.ViewBookings, like /growth and /top-cities.
  { id: 'occupancyForecast',   section: 'outlook',   source: 'forecast',  priority: 10, anyOf: [BOOK] },

  { id: 'activeHosts',         section: 'hosts',     source: 'summary',   priority: 10, anyOf: [HOST] },
  { id: 'listedUnits',         section: 'hosts',     source: 'summary',   priority: 20, anyOf: [HOST] },
  { id: 'occupancyRate',       section: 'hosts',     source: 'summary',   priority: 30, anyOf: [HOST] },
  { id: 'hostRetention',       section: 'hosts',     source: 'summary',   priority: 40, anyOf: [HOST] },

  { id: 'registeredGuests',    section: 'guests',    source: 'summary',   priority: 10, anyOf: [GUEST] },
  { id: 'returningGuests',     section: 'guests',    source: 'summary',   priority: 20, anyOf: [GUEST] },
  { id: 'appDownloads',        section: 'guests',    source: 'summary',   priority: 30, anyOf: [GUEST] },
  { id: 'guestAppRating',      section: 'guests',    source: 'summary',   priority: 40, anyOf: [GUEST] },

  { id: 'revenueSources',      section: 'details',   source: 'summary',   priority: 10, anyOf: [FIN] },
  // Compares merchantApp with guestApp, so it needs both groups.
  { id: 'hostGuestComparison', section: 'details',   source: 'summary',   priority: 20, anyOf: null, allOf: [HOST, GUEST] },
  { id: 'topCities',           section: 'details',   source: 'topCities', priority: 30, anyOf: [BOOK] },
];

@Injectable({ providedIn: 'root' })
export class DashboardAccessService {
  private readonly login = inject(LoginService);

  /**
   * Endpoints that answered 403 in this session — the server is the authority, so a
   * permission revoked after sign-in hides its widgets instead of showing an error.
   * Cleared whenever the permissions change (sign-in, refresh, user switch).
   */
  private readonly forbidden = signal<ReadonlySet<DashboardSource>>(new Set());

  /** May the admin open the dashboard at all (same rule as the route guard). */
  readonly canOpenDashboard = computed(() =>
    canAccessPage(PAGE_ACCESS.dashboard, this.login.permissions(), this.login.sidebar())
  );

  /**
   * Widgets whose data the last summary left out (permission-scoped response, TAS-2508).
   * Replaced by every summary, so it follows the server, and cleared with the session.
   */
  private readonly withheld = signal<ReadonlySet<DashboardWidgetId>>(new Set());

  /** Visible widgets, sorted by section order then priority. */
  readonly visible = computed<DashboardWidget[]>(() => {
    if (!this.login.isLoggedIn()) return [];
    const withheld = this.withheld();
    return visibleWidgets(DASHBOARD_WIDGETS, this.login.permissions(), this.login.sidebar(), this.forbidden())
      .filter(w => !withheld.has(w.id));
  });

  private readonly visibleIds = computed(() => new Set(this.visible().map(w => w.id)));

  constructor() {
    effect(() => {
      this.login.permissions();
      this.login.currentUser();
      untracked(() => {
        this.forbidden.set(new Set());
        this.withheld.set(new Set());
      });
    });
  }

  /** Called by DashboardService with every summary it receives. */
  applySummary(summary: DashboardSummary): void {
    const next = new Set(withheldWidgets(summary));
    const cur = this.withheld();
    if (next.size === cur.size && [...next].every(id => cur.has(id))) return;
    this.withheld.set(next);
  }

  can(id: DashboardWidgetId): boolean {
    return this.visibleIds().has(id);
  }

  /** Visible widgets of one section, in display order. */
  inSection(section: DashboardSectionId): DashboardWidget[] {
    return this.visible().filter(w => w.section === section);
  }

  /** Called by DashboardService when an endpoint answers 403. */
  markForbidden(source: DashboardSource): void {
    if (this.forbidden().has(source)) return;
    this.forbidden.update(set => new Set([...set, source]));
  }
}

const SECTION_ORDER: Record<DashboardSectionId, number> = {
  overview: 0, analytics: 1, outlook: 2, hosts: 3, guests: 4, details: 5,
};

/**
 * Summary-fed widgets whose data the server left out or sent as null (permission-scoped
 * response). A withheld value is never shown as zero: its widget is hidden. An empty
 * revenueSources array is real data, not withheld. The host-vs-guest comparison needs
 * both apps, so it is hidden when either is withheld.
 */
export function withheldWidgets(s: DashboardSummary): DashboardWidgetId[] {
  const out: DashboardWidgetId[] = [];
  const p = s.platform;
  if (p?.revenue == null) out.push('revenue');
  if (p?.completedBookings == null) out.push('completedBookings');
  if (p?.averageBookingValue == null) out.push('averageBookingValue');
  if (p?.cancellationRate == null) out.push('cancellationRate');
  if (s.merchantApp == null) out.push('activeHosts', 'listedUnits', 'occupancyRate', 'hostRetention');
  if (s.guestApp == null) out.push('registeredGuests', 'returningGuests', 'appDownloads', 'guestAppRating');
  if (s.merchantApp == null || s.guestApp == null) out.push('hostGuestComparison');
  if (s.revenueSources == null) out.push('revenueSources');
  return out;
}

/**
 * The visibility rule, kept pure so every role combination can be unit-tested:
 * dashboard access (same rule as the route guard) AND the widget's own permissions
 * (`anyOf` / `allOf`, when set) AND its endpoint hasn't answered 403.
 */
export function visibleWidgets(
  registry: readonly DashboardWidget[],
  permissions: string[] | null | undefined,
  sidebar: SidebarItem[] | null | undefined,
  forbidden: ReadonlySet<DashboardSource> = new Set(),
): DashboardWidget[] {
  if (!canAccessPage(PAGE_ACCESS.dashboard, permissions, sidebar)) return [];
  return registry
    .filter(w => !forbidden.has(w.source))
    .filter(w => w.anyOf == null || w.anyOf.some(p => hasPermission(permissions, p)))
    .filter(w => !w.allOf?.length || w.allOf.every(p => hasPermission(permissions, p)))
    .slice()
    .sort((a, b) => SECTION_ORDER[a.section] - SECTION_ORDER[b.section] || a.priority - b.priority);
}
