// Any field may be null: no value in the period (e.g. no completed bookings → no average),
// or no previous period to compare with (BUG-3245). null is never shown as zero.
export interface MetricComparison {
  value: number | null;
  previousValue: number | null;
  changePercentage: number | null;
}

export interface RateComparison {
  value: number | null;
  previousValue: number | null;
  changePercentagePoints: number | null;
}

export interface UnavailableMetric {
  value: number | null;
  availability: 'notConfigured' | string;
  requiredSource: string;
}

export interface DashboardSummary {
  asOfUtc: string;
  currency: 'SAR' | string;
  period: {
    fromUtc: string;
    toUtc: string;
    comparisonFromUtc: string;
    comparisonToUtc: string;
    timeZone: string;
  };
  // Permission-scoped groups (TAS-2508): the server leaves out (or sends null for) every
  // group — or platform metric — the admin may not see. Never read a missing one as zero;
  // the widgets it feeds are hidden (see withheldWidgets in services/dashboard-widgets.ts).
  platform?: {
    revenue?: MetricComparison | null;
    completedBookings?: MetricComparison | null;
    averageBookingValue?: MetricComparison | null;
    cancellationRate?: RateComparison | null;
  } | null;
  guestApp?: {
    registeredGuests: number;
    returningGuestRate: number;
    averageAppRating: number | null;
    openComplaints: number;
    /** Share of guests whose gender is known (identity-verified), not of all guests. */
    malePercentage: number;
    femalePercentage: number;
    /** Guests whose gender is unknown (not identity-verified). Optional until every backend ships it. */
    unknownGenderCount?: number;
    /** unknownGenderCount as a share of all registered guests. */
    unknownGenderPercentage?: number;
    downloads: UnavailableMetric;
  } | null;
  merchantApp?: {
    activeMerchants: number;
    listedUnits: number;
    occupancyRate: number;
    merchantRetentionRate: number;
    openComplaints: number;
    averageAppRating: UnavailableMetric;
  } | null;
  /** Missing/null = withheld; an empty array is real data (no revenue in the period). */
  revenueSources?: Array<{
    key: 'bookingCommissions' | 'subscriptions' | 'usageServices' | string;
    amount: number;
    percentage: number;
  }> | null;
  dataQuality: Array<{ code: string; message: string }>;
}

export interface DashboardGrowth {
  asOfUtc: string;
  period: { fromUtc: string; toUtc: string; timeZone: string };
  granularity: 'daily' | 'weekly' | 'monthly';
  totals: { newGuests: number; newMerchants: number; bookings: number };
  points: Array<{
    startUtc: string;
    endUtc: string;
    label: string;
    newGuests: number;
    newMerchants: number;
    bookings: number;
  }>;
}

export interface DashboardTopCities {
  asOfUtc: string;
  period: { fromUtc: string; toUtc: string; timeZone: string };
  totalBookings: number;
  mappedBookings: number;
  unmappedBookings: number;
  cities: Array<{
    rank: number;
    city: string;
    cityAr: string;
    cityEn: string;
    bookings: number;
    units: number;
    percentage: number;
  }>;
}

export type InsightSeverity = 'critical' | 'warning' | 'opportunity' | 'info';

export interface DashboardInsight {
  key: string;
  category: 'finance' | 'operations' | 'bookings' | 'support' | 'growth' | string;
  severity: InsightSeverity;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  value: number;
  unit: 'count' | 'percentage' | string;
  actionPath: string | null;
}

export interface DashboardInsights {
  generatedAtUtc: string;
  insights: DashboardInsight[];
}

/**
 * TAS-3223: GET /api/dashboard/forecast — the platform's occupancy outlook for the next
 * `horizonDays`, per city and per week. Aggregated only (pooled across accounts, never one
 * host's figures). Percentages are 0..100.
 */
export interface DashboardForecastWeek {
  /** Property-calendar days (yyyy-MM-dd), both included. */
  periodStart: string;
  periodEnd: string;
  availableUnitNights: number;
  /** Already on the books today — always real. */
  confirmedOccupiedUnitNights: number;
  confirmedOccupancyPercent: number;
  forecastLowPercent: number;
  forecastMidPercent: number;
  forecastHighPercent: number;
  /** Same Saudi day-type/season in the past; null = no such history yet (never zero). */
  historicalAverageOccupancyPercent: number | null;
  /** 'RunRate' | 'PlatformPooled' | 'OwnHistory' (OwnHistory = this city's pooled curve). */
  tier: string;
}

export interface DashboardForecastCity {
  city: string;
  cityAr: string;
  cityEn: string;
  availableUnits: number;
  /** Distinct accounts this city's figures are pooled across. */
  accountCount: number;
  /** False = the range rests on confirmed bookings alone (too little history for a forecast). */
  hasEnoughData: boolean;
  weeks: DashboardForecastWeek[];
}

export interface DashboardForecastOpportunity {
  city: string;
  cityAr: string;
  cityEn: string;
  periodStart: string;
  periodEnd: string;
  forecastMidPercent: number;
  historicalAverageOccupancyPercent: number;
  /** historical − forecastMid, in percentage points; biggest gap first. */
  gapPercent: number;
}

export interface DashboardForecast {
  asOfUtc: string;
  horizonDays: number;
  /** Busiest city first; empty = no live, bookable property (the "not enough data" state). */
  cities: DashboardForecastCity[];
  opportunities: DashboardForecastOpportunity[];
}

export interface DashboardFilters {
  from?: string;
  to?: string;
  timeZone?: string;
}
