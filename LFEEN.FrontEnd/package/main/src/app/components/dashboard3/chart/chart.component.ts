import { Component, DestroyRef, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
  NgApexchartsModule,
  ChartComponent as ApexChartComponent,
  ApexAxisChartSeries,
  ApexChart,
  ApexXAxis,
  ApexYAxis,
  ApexStroke,
  ApexFill,
  ApexGrid,
  ApexDataLabels,
  ApexTooltip,
  ApexMarkers,
  ApexPlotOptions,
} from 'ng-apexcharts';
import { ThemeService } from '../../../services/theme.service';
import { AppPluralPipe } from '../../../pipes/app-plural.pipe';
import { DashboardService } from '../../../pages/dashboards/dashboard3/services/dashboard.service';
import { createDashboardPanel, dashboardPart, inertPanel } from '../../../pages/dashboards/dashboard3/services/dashboard-panel';
import { DashboardGrowth, DashboardSummary } from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/interfaces/dashboard.model';
import {
  EM_DASH,
  dashboardLocale,
  formatDecimal,
  formatInteger,
  formatRate,
} from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/dashboard-format';
import { D3IconComponent, D3IconName } from '../d3-icon/d3-icon.component';
import { CountUpDirective } from '../count-up/count-up.directive';
import { TruncateTitleDirective } from '../truncate-title/truncate-title.directive';

export type ChartOptions = {
  series: ApexAxisChartSeries;
  chart: ApexChart;
  xaxis: ApexXAxis;
  yaxis: ApexYAxis;
  stroke: ApexStroke;
  fill: ApexFill;
  grid: ApexGrid;
  dataLabels: ApexDataLabels;
  tooltip: ApexTooltip;
  markers: ApexMarkers;
  plotOptions: ApexPlotOptions;
  colors: string[];
};

interface ComparisonRow {
  label: string;
  hosts: string;
  guests: string;
  /** Values that need attention (open complaints) are tinted amber. */
  attention?: boolean;
}

type GrowthSeriesKey = 'newGuests' | 'newMerchants' | 'bookings';

interface GrowthTab {
  key: GrowthSeriesKey;
  label: string;
  icon: D3IconName;
  /** Palette variable (_palette.scss) — follows light / dark mode. */
  token: string;
  /** The same colour for CSS (template bindings). */
  color: string;
}

const TABS: GrowthTab[] = [
  // Each series in its own colour, the same as on the rest of the page:
  // guests = guest app green, hosts = host app blue, bookings = navy.
  { key: 'newGuests', label: 'd3.chart.tabNewGuests', icon: 'guests', token: '--d3-emerald-600', color: 'var(--d3-emerald-600)' },
  { key: 'newMerchants', label: 'd3.chart.tabNewHosts', icon: 'hosts', token: '--d3-blue-600', color: 'var(--d3-blue-600)' },
  { key: 'bookings', label: 'd3.chart.tabBookings', icon: 'bookings', token: '--d3-gray-900', color: 'var(--d3-gray-900)' },
];

// ApexCharts draws SVG from JS, so these palette variables are resolved to real colours
// (ThemeService.color) each time the options are built — and rebuilt on a light/dark switch.
const AXIS_TOKEN = '--d3-slate-400';
const GRID_TOKEN = '--d3-slate-100';
/** Most date labels under the chart; the rest are skipped so they never overlap. */
const MAX_X_LABELS = 6;
/** dataQuality code: male/female percentages cover identity-verified guests only. */
const GENDER_UNKNOWN_CODE = 'GENDER_UNKNOWN_FOR_UNVERIFIED_GUESTS';

type GrowthPoint = DashboardGrowth['points'][number];

/**
 * Bucket dates in the period's own time zone (the API sends it), so a Riyadh day never
 * shows as the previous day. A monthly bucket is named by its month, others by their day.
 */
function bucketDate(point: GrowthPoint, growth: DashboardGrowth, lang: string, long: boolean): string {
  const date = new Date(point.startUtc);
  if (isNaN(date.getTime())) return point.label;
  const options: Intl.DateTimeFormatOptions = growth.granularity === 'monthly'
    ? { month: 'long', year: 'numeric' }
    : { day: 'numeric', month: long ? 'long' : 'short', ...(long ? { year: 'numeric' } : {}) };
  try {
    return date.toLocaleDateString(dashboardLocale(lang), { ...options, timeZone: growth.period?.timeZone });
  } catch {
    // Unknown time zone name: fall back to the browser's.
    return date.toLocaleDateString(dashboardLocale(lang), options);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

@Component({
  selector: 'app-dashboard3-chart',
  standalone: true,
  imports: [CommonModule, NgApexchartsModule, TranslateModule, AppPluralPipe, D3IconComponent, CountUpDirective, TruncateTitleDirective],
  templateUrl: './chart.component.html',
  styleUrl: './chart.component.scss'
})
export class ChartComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dashboard = inject(DashboardService);
  private readonly translate = inject(TranslateService);
  private readonly theme = inject(ThemeService);

  /** 'growth' = the growth chart, 'comparison' = hosts vs guests table, 'gender' = guest gender split. */
  readonly part = dashboardPart<'growth' | 'comparison' | 'gender'>();
  readonly showGrowth = this.part === 'all' || this.part === 'growth';
  readonly showComparison = this.part === 'all' || this.part === 'comparison';
  readonly showGender = this.part === 'all' || this.part === 'gender';

  readonly growth = this.showGrowth
    ? createDashboardPanel(this.dashboard.filters, (f) => this.dashboard.getGrowth(f))
    : inertPanel<DashboardGrowth>();
  readonly summary = this.showComparison || this.showGender
    ? createDashboardPanel(this.dashboard.filters, (f) => this.dashboard.getSummary(f))
    : inertPanel<DashboardSummary>();
  readonly lang = signal(this.translate.currentLang || 'ar');

  private readonly apex = viewChild(ApexChartComponent);

  readonly tabs = TABS;
  readonly activeTab = signal(0);

  readonly growthPoints = computed(() => this.growth.data()?.points ?? []);
  readonly activeKey = computed(() => TABS[this.activeTab()].key);

  /** Every value of the active tab is zero — a flat line would read as a broken chart. */
  readonly isEmpty = computed(() => {
    const key = this.activeKey();
    return this.growthPoints().every((p) => !p[key]);
  });

  /** The API's own totals for the period, shown in each tab. */
  totalFor(key: GrowthSeriesKey): number | null {
    return this.growth.data()?.totals?.[key] ?? null;
  }

  readonly formatTotal = (n: number) => formatInteger(n, this.lang());

  // Built from the data and language only — the active tab is read untracked, so switching
  // tabs never rebuilds the chart: setTab() morphs the existing one (see below).
  readonly chartOptions = computed<ChartOptions>(() => {
    const growth = this.growth.data();
    const lang = this.lang();
    this.theme.resolved(); // colours change with light / dark
    return this.buildOptions(growth, lang, untracked(this.activeTab));
  });

  readonly comparisonRows = computed<ComparisonRow[]>(() => this.buildRows(this.summary.data(), this.lang()));

  /**
   * Guest gender split. Male/female percentages are shares of guests whose gender
   * is actually known (verified), so the bar covers the known guests only and the
   * unknown guests are reported beside it — never folded into "female".
   */
  readonly genderDistribution = computed(() => {
    const s = this.summary.data();
    const g = s?.guestApp;
    if (!g) return null;

    // The backend flags verified-only percentages through dataQuality even when the
    // unknown-gender counts are not in the payload — still tell the admin.
    const verifiedOnlyFlag = (s?.dataQuality ?? []).some((q) => q.code === GENDER_UNKNOWN_CODE);
    const male = g.malePercentage ?? 0;
    const female = g.femalePercentage ?? 0;
    const hasUnknownField = typeof g.unknownGenderCount === 'number';
    const unknownCount = hasUnknownField ? (g.unknownGenderCount as number) : 0;
    const knownCount = hasUnknownField ? Math.max(0, g.registeredGuests - unknownCount) : null;

    return {
      segments: [
        { label: 'd3.chart.segMale', value: male, color: 'var(--d3-blue-600)', soft: 'var(--d3-blue-50)', ink: 'var(--d3-blue-700)' },
        { label: 'd3.chart.segFemale', value: female, color: 'var(--d3-violet-600)', soft: 'var(--d3-violet-50)', ink: 'var(--d3-violet-700)' },
      ],
      // No known-gender guests → a 0%/0% bar would be meaningless, show a note instead.
      hasKnownData: knownCount !== 0 && male + female > 0,
      hasUnknownField,
      verifiedOnlyNote: !hasUnknownField && verifiedOnlyFlag,
      knownCount: knownCount ?? 0,
      totalCount: g.registeredGuests,
      unknownCount,
      unknownPercentage: g.unknownGenderPercentage ?? 0,
    };
  });

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.lang.set(event.lang));
  }

  setTab(idx: number): void {
    if (idx === this.activeTab()) return;
    this.activeTab.set(idx);
    const next = this.buildOptions(this.growth.data(), this.lang(), idx);
    // Animate the switch on the live chart instead of re-creating it.
    this.apex()?.updateOptions(
      { series: next.series, colors: next.colors, yaxis: next.yaxis, fill: next.fill, tooltip: next.tooltip },
      false,
      !reducedMotion(),
    );
  }

  /** Arrow keys move between the segmented tabs (WAI-ARIA tabs pattern). */
  onTabKey(event: KeyboardEvent): void {
    const forward = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    if (!forward && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const rtl = this.lang() !== 'en';
    let idx = this.activeTab();
    if (event.key === 'Home') idx = 0;
    else if (event.key === 'End') idx = TABS.length - 1;
    else {
      const step = (event.key === 'ArrowRight') !== rtl ? 1 : -1;
      idx = (idx + step + TABS.length) % TABS.length;
    }
    this.setTab(idx);
    const buttons = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons[idx]?.focus();
  }

  formatPercent(value: number): string {
    return formatRate(value, this.lang());
  }

  /** For the count-up on the gender tiles. */
  readonly formatPercentFn = (value: number) => formatRate(value, this.lang());

  formatCount(value: number): string {
    return formatInteger(value, this.lang());
  }

  private buildOptions(growth: DashboardGrowth | null, lang: string, tabIdx: number): ChartOptions {
    const points = growth?.points ?? [];
    const tab = TABS[tabIdx];
    const values = points.map((p) => p[tab.key]);
    const max = Math.max(1, ...values);
    const axisDates = growth ? points.map((p) => bucketDate(p, growth, lang, false)) : [];
    const tooltipDates = growth ? points.map((p) => bucketDate(p, growth, lang, true)) : [];
    // Whole numbers only: never more ticks than the top value (no "0.5 bookings").
    const yTicks = Math.min(4, Math.ceil(max));
    const seriesName = this.translate.instant(tab.label);
    const animate = !reducedMotion();
    const seriesColor = this.theme.color(tab.token);
    const axisColor = this.theme.color(AXIS_TOKEN);
    const gridColor = this.theme.color(GRID_TOKEN);

    return {
      series: [{ name: seriesName, data: values }],
      // Daily counts are discrete, so bars: a smoothed line invented dips and peaks
      // between days (and could dip below zero). Bars rise one after another on load.
      chart: {
        type: 'bar',
        height: 300,
        toolbar: { show: false },
        zoom: { enabled: false },
        fontFamily: 'Cairo, sans-serif',
        parentHeightOffset: 0,
        animations: {
          enabled: animate,
          speed: 700,
          animateGradually: { enabled: animate, delay: 25 },
          dynamicAnimation: { enabled: animate, speed: 450 },
        },
      },
      colors: [seriesColor],
      plotOptions: {
        bar: {
          columnWidth: '58%',
          borderRadius: 5,
          borderRadiusApplication: 'end',
        },
      },
      stroke: { show: false, width: 0 },
      fill: { type: 'solid', opacity: 1 },
      // Light dashed horizontal lines only, so the values can be read without clutter.
      grid: {
        show: true,
        borderColor: gridColor,
        strokeDashArray: 4,
        xaxis: { lines: { show: false } },
        yaxis: { lines: { show: true } },
        padding: { left: 8, right: 16, top: 4, bottom: 0 },
      },
      dataLabels: { enabled: false },
      markers: { size: 0 },
      tooltip: {
        enabled: true,
        // Custom card: period on top, colored dot + series + value below.
        custom: ({ series, dataPointIndex }: { series: number[][]; dataPointIndex: number }) => {
          const value = series?.[0]?.[dataPointIndex];
          const date = tooltipDates[dataPointIndex] ?? '';
          return `<div class="d3-apx-tip">
            <div class="d3-apx-tip-date">${escapeHtml(date)}</div>
            <div class="d3-apx-tip-row">
              <span class="d3-apx-tip-dot" style="background:${seriesColor}"></span>
              <span class="d3-apx-tip-name">${escapeHtml(seriesName)}</span>
              <span class="d3-apx-tip-value">${escapeHtml(value == null ? EM_DASH : formatInteger(value, lang))}</span>
            </div>
          </div>`;
        },
      },
      xaxis: {
        categories: axisDates,
        tickAmount: Math.min(MAX_X_LABELS, Math.max(1, points.length - 1)),
        labels: {
          show: true,
          rotate: 0,
          hideOverlappingLabels: true,
          style: { colors: axisColor, fontSize: '11px', fontWeight: 600 },
        },
        axisBorder: { show: false },
        axisTicks: { show: false },
        crosshairs: { show: true, fill: { type: 'solid', color: this.theme.color('--d3-slate-100') } },
        tooltip: { enabled: false },
      },
      yaxis: {
        min: 0,
        max: Math.ceil(max * 1.1),
        tickAmount: yTicks,
        forceNiceScale: true,
        labels: {
          show: true,
          style: { colors: axisColor, fontSize: '11px', fontWeight: 600 },
          formatter: (v) => formatInteger(v, lang),
        },
        axisBorder: { show: false },
        axisTicks: { show: false },
      },
    };
  }

  private buildRows(s: DashboardSummary | null, lang: string): ComparisonRow[] {
    const g = s?.guestApp;
    const m = s?.merchantApp;
    // The comparison needs both apps; with either withheld the widget is hidden (TAS-2508).
    if (!g || !m) return [];
    const rating = (v: number | null) => (v == null ? EM_DASH : formatDecimal(v, lang));
    // Unavailable metrics stay as a dash — null is "not connected", never zero.
    const unavailable = (v: number | null) => (v == null ? EM_DASH : formatInteger(v, lang));

    const rows: ComparisonRow[] = [
      { label: 'd3.chart.rowTotal', guests: formatInteger(g.registeredGuests, lang), hosts: formatInteger(m.activeMerchants, lang) },
      { label: 'd3.chart.rowDownloads', guests: unavailable(g.downloads.value), hosts: EM_DASH },
      { label: 'd3.chart.rowRating', guests: rating(g.averageAppRating), hosts: rating(m.averageAppRating.value) },
      { label: 'd3.chart.rowOpenComplaints', guests: formatInteger(g.openComplaints, lang), hosts: formatInteger(m.openComplaints, lang), attention: true },
    ];
    // A row with no value on either side (source not connected yet) says nothing — drop it;
    // it comes back on its own once the store data is wired.
    return rows.filter((r) => r.guests !== EM_DASH || r.hosts !== EM_DASH);
  }
}
