import { Component, DestroyRef, ElementRef, computed, inject, signal, viewChild, viewChildren } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { MatMenuItem, MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TablerIconsModule } from 'angular-tabler-icons';
import {
  NgApexchartsModule,
  ApexAnnotations,
  ApexAxisChartSeries,
  ApexChart,
  ApexDataLabels,
  ApexFill,
  ApexGrid,
  ApexLegend,
  ApexPlotOptions,
  ApexStroke,
  ApexTooltip,
  ApexXAxis,
  ApexYAxis,
} from 'ng-apexcharts';
import { ThemeService } from '../../../services/theme.service';
import { DashboardService } from '../../../pages/dashboards/dashboard3/services/dashboard.service';
import { createDashboardPanel } from '../../../pages/dashboards/dashboard3/services/dashboard-panel';
import { PermissionService } from '../../../pages/dashboards/dashboard3/services/permission.service';
import { LoginService } from '../../../pages/dashboards/dashboard3/services/login/login.service';
import { PAGE_ACCESS, canAccessPage } from '../../../guards/page-access';
import {
  DashboardFilters,
  DashboardForecastOpportunity,
} from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/interfaces/dashboard.model';
import {
  EM_DASH,
  dashboardLocale,
  formatDecimal,
  formatInteger,
  formatRate,
} from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/dashboard-format';
import { D3IconComponent } from '../d3-icon/d3-icon.component';
import {
  ALL_CITIES,
  ForecastWeekRow,
  buildForecastView,
  cityLabel,
  forecastCityOptions,
  offerQueryParams,
  resolveCity,
} from './forecast-view';

/** The forecast horizon the card asks for (TAS-3223: "90 days"). */
export const FORECAST_DAYS = 90;
/** Opportunities shown before "show all". */
const OPPORTUNITIES_PREVIEW = 4;
/** The city menu gets a search box from this many cities on (same rule as the units page). */
const CITY_SEARCH_FROM = 7;

// Palette variables (_palette.scss), resolved to real colours for ApexCharts on every
// light/dark switch. The site's own black/gray scale: darkest = what is certain, lighter
// = less certain; the historical average is a hollow ring so it never reads as a bar.
const CONFIRMED_TOKEN = '--d3-gray-900';
const MID_TOKEN = '--d3-gray-500';
const UPPER_TOKEN = '--d3-gray-200';
const HISTORY_TOKEN = '--d3-gray-900';
const AXIS_TOKEN = '--d3-slate-400';
const GRID_TOKEN = '--d3-slate-100';

export type ForecastChartOptions = {
  series: ApexAxisChartSeries;
  chart: ApexChart;
  xaxis: ApexXAxis;
  yaxis: ApexYAxis;
  stroke: ApexStroke;
  fill: ApexFill;
  grid: ApexGrid;
  dataLabels: ApexDataLabels;
  tooltip: ApexTooltip;
  legend: ApexLegend;
  plotOptions: ApexPlotOptions;
  annotations: ApexAnnotations;
  colors: string[];
};

export interface LegendItem {
  key: 'confirmed' | 'mid' | 'upper' | 'historical';
  label: string;
  /** CSS colour (palette variable) of the dot. */
  color: string;
  /** Hollow ring (the historical-average marker) instead of a filled dot. */
  ring?: boolean;
}

/**
 * Top of the y axis: four even, readable steps just above the highest value, so a
 * platform at 5% is drawn at 5% scale (not flattened under a fixed 20% or 100%).
 */
export function niceAxisMax(peak: number): number {
  const target = Math.max(0.5, peak) * 1.1;
  const step = [0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25].find((s) => s * 4 >= target) ?? 25;
  return Math.min(100, step * 4);
}

/** A share that rounds to 0.0% but isn't zero reads "<0.1%", never a false 0. */
export function formatShare(value: number, lang: string): string {
  if (value > 0 && value < 0.05) return `<${formatRate(0.1, lang)}`;
  return formatRate(value, lang);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** yyyy-MM-dd is a calendar day: format it as such, never shifted by the browser's zone. */
export function formatDay(day: string, lang: string, withYear = false): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (isNaN(d.getTime())) return day;
  return d.toLocaleDateString(dashboardLocale(lang), {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

export function formatPeriod(start: string, end: string, lang: string): string {
  return `${formatDay(start, lang)} – ${formatDay(end, lang)}`;
}

/**
 * TAS-3223 — "Platform occupancy forecast (90 days)" on the CEO dashboard: confirmed
 * occupancy already on the books, the forecast range on top of it and the historical
 * average of the same season, per city or for every city; plus the cities/weeks clearly
 * below their own average, each with a shortcut to create a platform offer for that stay.
 */
@Component({
  selector: 'app-dashboard3-forecast',
  standalone: true,
  imports: [CommonModule, RouterModule, TranslateModule, AppPluralPipe, NgApexchartsModule, MatMenuModule, TablerIconsModule, D3IconComponent],
  templateUrl: './forecast.component.html',
  styleUrl: './forecast.component.scss',
})
export class ForecastComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dashboard = inject(DashboardService);
  private readonly translate = inject(TranslateService);
  private readonly theme = inject(ThemeService);
  private readonly perms = inject(PermissionService);
  private readonly login = inject(LoginService);

  readonly days = FORECAST_DAYS;

  // Always "from today": the dashboard's period filter does not apply, so this panel has
  // its own, constant filters and is never refetched when the period changes. The city
  // filter works on the one all-cities answer (no request per city, and the list of
  // cities stays complete).
  private readonly noFilters = signal<DashboardFilters>({}).asReadonly();
  readonly forecast = createDashboardPanel(this.noFilters, () => this.dashboard.getForecast(FORECAST_DAYS));

  readonly lang = signal(this.translate.currentLang || 'ar');
  readonly selectedCity = signal<string>(ALL_CITIES);
  readonly showAllOpportunities = signal(false);

  /** The selected city, or every city when it is no longer in the answer. */
  readonly city = computed(() => resolveCity(this.forecast.data(), this.selectedCity()));
  readonly cityOptions = computed(() => forecastCityOptions(this.forecast.data(), this.lang()));
  readonly cityQuery = signal('');
  private readonly cityOptionItems = viewChildren(MatMenuItem);
  private readonly cityTrigger = viewChild<MatMenuTrigger>('cityTrigger');
  private readonly citySearchInput = viewChild<ElementRef<HTMLInputElement>>('citySearch');
  readonly citySearchable = computed(() => this.cityOptions().length >= CITY_SEARCH_FROM);
  /** Cities matching the menu's search (Arabic or English name, or the API key). */
  readonly filteredCities = computed(() => {
    const q = this.cityQuery().trim().toLowerCase();
    if (!q) return this.cityOptions();
    const cities = this.forecast.data()?.cities ?? [];
    return this.cityOptions().filter((o) => {
      const c = cities.find((x) => x.city === o.key);
      return [o.label, o.key, c?.cityAr, c?.cityEn].some((s) => (s ?? '').toLowerCase().includes(q));
    });
  });
  readonly cityLabel = computed(() => {
    // instant() isn't a signal: read lang() so "All cities" follows a language switch (BUG-4155).
    this.lang();
    const key = this.city();
    if (key === ALL_CITIES) return this.translate.instant('d3.forecast.allCities') as string;
    return this.cityOptions().find((o) => o.key === key)?.label ?? key;
  });
  readonly view = computed(() => buildForecastView(this.forecast.data(), this.city()));
  readonly selectedCityData = computed(() => {
    const key = this.city();
    return key === ALL_CITIES ? null : this.forecast.data()?.cities.find((c) => c.city === key) ?? null;
  });

  /** No live, bookable property at all (or no week to show). */
  readonly noData = computed(() => {
    const d = this.forecast.data();
    return !!d && (!d.cities?.length || !this.view()?.weeks.length);
  });

  readonly hasHistory = computed(() => (this.view()?.weeks ?? []).some((w) => w.historical != null));

  /**
   * BUG-3983 — at least one week has no historical average (no earlier data for that season,
   * e.g. Ramadan and Eid move every year). The backend's null is correct; the card says why
   * the ring is missing instead of leaving a bare "—".
   */
  readonly missingHistory = computed(() => (this.view()?.weeks ?? []).some((w) => w.historical == null));

  readonly opportunities = computed(() => this.view()?.opportunities ?? []);
  readonly visibleOpportunities = computed(() =>
    this.showAllOpportunities() ? this.opportunities() : this.opportunities().slice(0, OPPORTUNITIES_PREVIEW)
  );
  readonly hiddenOpportunities = computed(() => Math.max(0, this.opportunities().length - OPPORTUNITIES_PREVIEW));

  /**
   * The shortcut is only offered to an admin who may open platform offers and create one
   * (the create route and POST need PlatformOffers.Create — BUG-4090).
   */
  readonly canCreateOffer = computed(
    () =>
      canAccessPage(PAGE_ACCESS.platformOffers, this.login.permissions(), this.login.sidebar()) &&
      this.perms.actions('platformoffers').create
  );

  readonly asOf = computed(() => {
    const at = this.forecast.data()?.asOfUtc;
    if (!at) return '';
    const d = new Date(at);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString(dashboardLocale(this.lang()), {
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh',
    });
  });

  readonly legend = computed<LegendItem[]>(() => {
    this.lang();
    const t = (k: string) => this.translate.instant(k) as string;
    const items: LegendItem[] = [{ key: 'confirmed', label: t('d3.forecast.legendConfirmed'), color: 'var(--d3-gray-900)' }];
    if (this.view()?.hasEnoughData) {
      items.push({ key: 'mid', label: t('d3.forecast.legendMid'), color: 'var(--d3-gray-500)' });
      items.push({ key: 'upper', label: t('d3.forecast.legendUpper'), color: 'var(--d3-gray-200)' });
    }
    if (this.hasHistory()) {
      items.push({ key: 'historical', label: t('d3.forecast.legendHistorical'), color: 'var(--d3-gray-900)', ring: true });
    }
    return items;
  });

  readonly chartOptions = computed<ForecastChartOptions>(() => {
    const weeks = this.view()?.weeks ?? [];
    const withRange = !!this.view()?.hasEnoughData;
    const lang = this.lang();
    this.theme.resolved(); // colours change with light / dark
    return this.buildOptions(weeks, withRange, this.hasHistory(), lang);
  });

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.lang.set(event.lang));
  }

  setCity(key: string): void {
    this.selectedCity.set(key);
    this.showAllOpportunities.set(false);
  }

  setCityQuery(value: string): void {
    this.cityQuery.set(value);
  }

  /**
   * Keyboard path of the city search (review of 09/12): the box takes focus as the menu
   * opens, so it is reachable without a mouse; the trigger's ArrowDown still lands on it.
   */
  onCityMenuOpened(): void {
    this.setCityQuery('');
    if (!this.citySearchable()) return;
    // After mat-menu has focused its first item on open.
    setTimeout(() => this.citySearchInput()?.nativeElement.focus());
  }

  /**
   * In the search box: ArrowDown moves to the first result, Enter picks the first result
   * (or moves into the list when nothing is typed); Escape and Tab keep mat-menu's own
   * behaviour. Every other key stays in the box — letters and space would otherwise
   * reach mat-menu's type-ahead / item toggle.
   */
  searchKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape' || e.key === 'Tab') return;
    e.stopPropagation();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.focusFirstOption();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const first = this.filteredCities()[0];
      if (this.cityQuery().trim() && first) {
        this.setCity(first.key);
        this.cityTrigger()?.closeMenu(); // focus returns to the trigger
      } else if (!this.cityQuery().trim()) {
        this.focusFirstOption();
      }
    }
  }

  /**
   * MatMenu.focusFirstItem() does nothing while focus is already inside the panel (the
   * search box is), so focus the item itself — MatMenuItem.focus() also tells the menu's
   * key manager, so the arrow keys continue from there.
   */
  private focusFirstOption(): void {
    this.cityOptionItems()[0]?.focus('keyboard');
  }

  /** ArrowUp on the first option goes back to the search box (instead of wrapping to the last city). */
  optionKeydown(e: KeyboardEvent): void {
    const input = this.citySearchInput()?.nativeElement;
    if (e.key !== 'ArrowUp' || !input) return;
    e.preventDefault();
    e.stopPropagation();
    input.focus();
  }

  toggleOpportunities(): void {
    this.showAllOpportunities.update((v) => !v);
  }

  pct(value: number | null | undefined): string {
    return value == null ? EM_DASH : formatShare(value, this.lang());
  }

  /**
   * A gap in percentage points ("12.3"); the minus sign and the unit word come from the
   * translation. The API sends historical − forecast (positive); abs() keeps the badge
   * from reading "−−12.0" should a build ever send the opposite sign.
   */
  points(value: number): string {
    return formatDecimal(Math.abs(value), this.lang());
  }

  count(value: number): string {
    return formatInteger(value, this.lang());
  }

  period(start: string, end: string): string {
    return formatPeriod(start, end, this.lang());
  }

  opportunityCity(o: DashboardForecastOpportunity): string {
    return cityLabel(o, this.lang()) || o.city;
  }

  offerLink(): string[] {
    return ['/', this.lang() === 'en' ? 'en' : 'ar', 'd3', 'platform-offers', 'create'];
  }

  offerParams(o: DashboardForecastOpportunity): Record<string, string> {
    return offerQueryParams(o, this.lang());
  }

  trackOpportunity(o: DashboardForecastOpportunity): string {
    return `${o.city}|${o.periodStart}`;
  }

  /**
   * Weekly columns in the growth chart's style (rounded bars, same grid, axis and tooltip).
   * Each week is one stacked column in the site's gray scale: confirmed (near black) → up
   * to the most likely forecast (mid gray) → up to the forecast's upper bound (light gray).
   * The historical average of the same season is a hollow ring on each week, so "below
   * its average" is visible at a glance.
   */
  private buildOptions(weeks: ForecastWeekRow[], withRange: boolean, withHistory: boolean, lang: string): ForecastChartOptions {
    const animate = !reducedMotion();
    const confirmedColor = this.theme.color(CONFIRMED_TOKEN);
    const midColor = this.theme.color(MID_TOKEN);
    const upperColor = this.theme.color(UPPER_TOKEN);
    const historyColor = this.theme.color(HISTORY_TOKEN);
    const surfaceColor = this.theme.color('--d3-ink-0');
    const axisColor = this.theme.color(AXIS_TOKEN);
    const gridColor = this.theme.color(GRID_TOKEN);
    const t = (k: string) => this.translate.instant(k) as string;
    const categories = weeks.map((w) => formatDay(w.periodStart, lang));

    const series: ApexAxisChartSeries = [
      { name: t('d3.forecast.legendConfirmed'), data: weeks.map((w) => round2(w.confirmed)) },
    ];
    const colors = [confirmedColor];
    if (withRange) {
      series.push({ name: t('d3.forecast.legendMid'), data: weeks.map((w) => round2(Math.max(0, w.mid - w.confirmed))) });
      series.push({ name: t('d3.forecast.legendUpper'), data: weeks.map((w) => round2(Math.max(0, w.high - Math.max(w.mid, w.confirmed)))) });
      colors.push(midColor, upperColor);
    }

    const peak = Math.max(...weeks.flatMap((w) => [w.high, w.mid, w.confirmed, w.historical ?? 0]), 0);
    const yMax = niceAxisMax(peak);

    return {
      series,
      chart: {
        type: 'bar',
        stacked: true,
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
      colors,
      plotOptions: {
        bar: {
          columnWidth: '58%',
          borderRadius: 5,
          borderRadiusApplication: 'end',
          borderRadiusWhenStacked: 'last',
        },
      },
      stroke: { show: false, width: 0 },
      fill: { type: 'solid', opacity: 1 },
      // The legend is HTML above the chart (wraps, RTL-aware), like the growth tabs.
      legend: { show: false },
      // Historical average of the same season: one dot per week (null weeks get none).
      annotations: {
        points: withHistory
          ? weeks
              .map((w, i) => ({ w, x: categories[i] }))
              .filter(({ w }) => w.historical != null)
              .map(({ w, x }) => ({
                x,
                y: w.historical as number,
                marker: { size: 4, fillColor: surfaceColor, strokeColor: historyColor, strokeWidth: 2, shape: 'circle' },
              }))
          : [],
      },
      grid: {
        show: true,
        borderColor: gridColor,
        strokeDashArray: 4,
        xaxis: { lines: { show: false } },
        yaxis: { lines: { show: true } },
        padding: { left: 8, right: 16, top: 4, bottom: 0 },
      },
      dataLabels: { enabled: false },
      tooltip: {
        enabled: true,
        shared: true,
        intersect: false,
        // One card per week, built from our own rows (never from the stacked segments).
        custom: ({ dataPointIndex }: { dataPointIndex: number }) => {
          const w = weeks[dataPointIndex];
          if (!w) return '';
          const row = (color: string, name: string, value: string, muted = false) =>
            `<div class="d3-apx-tip-row"><span class="d3-apx-tip-dot" style="background:${color}"></span>` +
            `<span class="d3-apx-tip-name">${escapeHtml(name)}</span>` +
            `<span class="d3-apx-tip-value${muted ? ' is-muted' : ''}">${escapeHtml(value)}</span></div>`;
          const rows = [row(confirmedColor, t('d3.forecast.legendConfirmed'), formatShare(w.confirmed, lang))];
          if (withRange) {
            rows.push(row(midColor, t('d3.forecast.legendMid'), formatShare(w.mid, lang)));
            rows.push(row(upperColor, t('d3.forecast.legendRange'), `${formatShare(w.low, lang)} – ${formatShare(w.high, lang)}`));
          }
          rows.push(
            w.historical == null
              ? row(historyColor, t('d3.forecast.legendHistorical'), t('d3.forecast.noHistory'), true)
              : row(historyColor, t('d3.forecast.legendHistorical'), formatShare(w.historical, lang))
          );
          return `<div class="d3-apx-tip"><div class="d3-apx-tip-date">${escapeHtml(formatPeriod(w.periodStart, w.periodEnd, lang))}</div>${rows.join('')}</div>`;
        },
      },
      xaxis: {
        categories,
        tickAmount: Math.min(7, Math.max(1, weeks.length - 1)),
        labels: {
          show: true,
          rotate: 0,
          hideOverlappingLabels: true,
          style: { colors: axisColor, fontSize: '11px', fontWeight: 600 },
        },
        axisBorder: { show: false },
        axisTicks: { show: false },
        crosshairs: { show: true, fill: { type: 'solid', color: gridColor } },
        tooltip: { enabled: false },
      },
      yaxis: {
        min: 0,
        max: yMax,
        tickAmount: 4,
        labels: {
          show: true,
          style: { colors: axisColor, fontSize: '11px', fontWeight: 600 },
          formatter: (v) => `${yMax < 4 ? formatDecimal(v, lang) : formatInteger(v, lang)}%`,
        },
        axisBorder: { show: false },
        axisTicks: { show: false },
      },
    };
  }
}

/** Two decimals are plenty for a percentage bar (keeps Apex from drawing float noise). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
