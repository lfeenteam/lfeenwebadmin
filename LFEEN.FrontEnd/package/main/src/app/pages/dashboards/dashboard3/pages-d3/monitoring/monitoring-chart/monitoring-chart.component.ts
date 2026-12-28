import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ApexAnnotations, ApexAxisChartSeries, ApexChart, ApexDataLabels, ApexFill, ApexGrid, ApexLegend, ApexMarkers,
  ApexPlotOptions, ApexStroke, ApexTooltip, ApexXAxis, ApexYAxis, NgApexchartsModule,
} from 'ng-apexcharts';
import { TranslateService } from '@ngx-translate/core';
import { ThemeService } from 'src/app/services/theme.service';
import { MonitoringSeriesPoint, P95_GOOD_MS, P95_WARN_MS } from '../monitoring.model';
import { axisLabelsForWidth, countAxis, fmtHourLabel, fmtInt, fmtMs } from '../monitoring-format';

interface ChartOptions {
  series: ApexAxisChartSeries;
  chart: ApexChart;
  xaxis: ApexXAxis;
  yaxis: ApexYAxis[];
  stroke: ApexStroke;
  fill: ApexFill;
  grid: ApexGrid;
  dataLabels: ApexDataLabels;
  tooltip: ApexTooltip;
  markers: ApexMarkers;
  plotOptions: ApexPlotOptions;
  legend: ApexLegend;
  annotations: ApexAnnotations;
  colors: string[];
}

// Palette variables (resolved to real colours by ThemeService, rebuilt on a light/dark switch).
const REQUESTS_TOKEN = '--d3-slate-300';
const P95_TOKEN = '--d3-blue-600';
const AVG_TOKEN = '--d3-amber-500';
const ERROR_TOKEN = '--d3-red-700';
const GOOD_TOKEN = '--d3-green-700';
const SLOW_ZONE_TOKEN = '--d3-red-50';
const AXIS_TOKEN = '--d3-slate-500';
const GRID_TOKEN = '--d3-slate-100';
/** The ms axis always shows the 2 s line with room above it. */
const MIN_MS_AXIS = 2400;
/** Room taken by the two y axes and the grid padding (the x labels get the rest of the width). */
const Y_AXES_WIDTH = 96;
const X_LABEL_FONT = "600 11px Cairo, sans-serif";

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Width in px of an x-axis label (same font as the axis); a safe estimate without canvas. */
function measureLabel(text: string): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  }
  if (!measureCtx) return text.length * 7;
  measureCtx.font = X_LABEL_FONT;
  return measureCtx.measureText(text).width;
}

function sameLabels(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * ApexCharts 3.x has no `annotations.position`: y-axis annotations are always drawn ON TOP of
 * the series, so the opaque "slower than 2 s" zone hid every point inside it (a one-hour
 * drawer's p95 / average dots, BUG-4997). Moves the annotations group right behind the first
 * series after every draw (mount, update, resize); the zone stays above the grid as before.
 */
export function sendAnnotationsBack(chart: { el?: Element } | null | undefined): void {
  const inner = chart?.el?.querySelector('.apexcharts-inner');
  const annotations = inner?.querySelector(':scope > .apexcharts-yaxis-annotations');
  const firstSeries = inner?.querySelector(':scope > .apexcharts-plot-series');
  if (inner && annotations && firstSeries) inner.insertBefore(annotations, firstSeries);
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** A round axis top: 2400 → 2400, 5730 → 6000, 132 → 140. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const step = Math.pow(10, Math.floor(Math.log10(v))) / 2;
  return Math.ceil(v / step) * step;
}

/**
 * Hourly chart of the monitoring screen and the API drawer (TAS-2944): requests as bars on
 * the start axis, p95 (and the average, in the drawer) as lines in ms on the end axis, hours
 * with server errors as red dots. The "slower than 2 s" zone and the 500 ms / 2 s lines are
 * drawn BEHIND the bars, and the bars keep headroom so they don't reach into the zone.
 */
@Component({
  selector: 'app-monitoring-chart',
  standalone: true,
  imports: [NgApexchartsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mc" [attr.dir]="'ltr'" [style.min-height.px]="width() ? null : height()">
      <!-- Drawn once the width is known, so the x labels are picked for the real size. -->
      @if (width() > 0) {
        @let o = options();
        <apx-chart
          [series]="o.series" [chart]="o.chart" [xaxis]="o.xaxis" [yaxis]="o.yaxis" [stroke]="o.stroke"
          [fill]="o.fill" [grid]="o.grid" [dataLabels]="o.dataLabels" [tooltip]="o.tooltip" [markers]="o.markers"
          [plotOptions]="o.plotOptions" [legend]="o.legend" [annotations]="o.annotations" [colors]="o.colors">
        </apx-chart>
      }
    </div>
  `,
  styleUrl: './monitoring-chart.component.scss',
})
export class MonitoringChartComponent {
  private translate = inject(TranslateService);
  private theme = inject(ThemeService);

  /** Hourly points, oldest first, gaps already filled (fillHourlySeries). */
  readonly points = input<MonitoringSeriesPoint[]>([]);
  /** Show the average line too (the drawer). */
  readonly showAvg = input(false);
  /** Red dots on hours with 5xx errors. */
  readonly showErrors = input(true);
  readonly height = input(280);

  readonly lang = signal(this.translate.currentLang || 'ar');
  /** Width of the chart in px (0 until measured). */
  readonly width = signal(0);

  /**
   * The x-axis label of each point ('' = none), picked for the chart's width (BUG-3871). Only
   * a different set of labels redraws the chart, not every pixel of a resize.
   */
  private readonly axisLabels = computed(
    () => axisLabelsForWidth(this.points() ?? [], this.lang(), this.width() - Y_AXES_WIDTH, measureLabel),
    { equal: sameLabels },
  );

  constructor() {
    const destroyRef = inject(DestroyRef);
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

    this.translate.onLangChange
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(e => this.lang.set(e.lang));

    afterNextRender(() => {
      const read = () => this.width.set(Math.round(host.getBoundingClientRect().width));
      read();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(read);
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  readonly options = computed<ChartOptions>(() => {
    const points = this.points() ?? [];
    const lang = this.lang();
    const showAvg = this.showAvg();
    this.theme.resolved(); // colours follow light / dark

    const axisLabels = this.axisLabels();
    const tipLabels = points.map(p => fmtHourLabel(p.hourUtc, lang, true, true));

    const t = (k: string) => this.translate.instant(`d3.monitoring.chart.${k}`);
    const requestsName = t('requests');
    const p95Name = t('p95');
    const avgName = t('avg');
    const errorsName = t('errors');

    const requests = points.map(p => p.requests ?? 0);
    const p95 = points.map(p => p.p95Ms ?? 0);
    const avg = points.map(p => (typeof p.avgMs === 'number' ? p.avgMs : 0));
    const errors = points.map(p => (typeof p.errors5xx === 'number' ? p.errors5xx : 0));
    const showErrors = this.showErrors() && errors.some(e => e > 0);

    const c = {
      requests: this.theme.color(REQUESTS_TOKEN),
      p95: this.theme.color(P95_TOKEN),
      avg: this.theme.color(AVG_TOKEN),
      error: this.theme.color(ERROR_TOKEN),
      good: this.theme.color(GOOD_TOKEN),
      zone: this.theme.color(SLOW_ZONE_TOKEN),
      axis: this.theme.color(AXIS_TOKEN),
      grid: this.theme.color(GRID_TOKEN),
    };

    // Requests get 25% headroom in whole steps (BUG-4997); the ms axis always has the 2 s line in view.
    const reqAxis = countAxis(Math.max(0, ...requests));
    const reqMax = reqAxis.max;
    const msMax = niceMax(Math.max(MIN_MS_AXIS, ...p95, ...(showAvg ? avg : [])) * 1.05);
    // Error dots sit just above the base line, on the requests axis.
    const dotY = reqMax * 0.035;

    const series: ApexAxisChartSeries = [
      { name: requestsName, type: 'column', data: requests },
      { name: p95Name, type: 'line', data: p95 },
      ...(showAvg ? [{ name: avgName, type: 'line', data: avg }] : []),
      ...(showErrors ? [{ name: errorsName, type: 'scatter', data: errors.map(e => (e > 0 ? dotY : null)) }] : []),
    ];
    const colors = [c.requests, c.p95, ...(showAvg ? [c.avg] : []), ...(showErrors ? [c.error] : [])];
    const strokeWidths = [0, 2.5, ...(showAvg ? [2] : []), ...(showErrors ? [0] : [])];
    const dashes = [0, 0, ...(showAvg ? [5] : []), ...(showErrors ? [0] : [])];
    // A line can't be drawn through a single point: with one hour only, p95 / average show as dots (BUG-4997).
    const lineMarker = points.length === 1 ? 5 : 0;
    const markerSizes = [0, lineMarker, ...(showAvg ? [lineMarker] : []), ...(showErrors ? [5] : [])];

    const labelStyle = { colors: c.axis, fontSize: '11px', fontWeight: 600 };
    const animate = !reducedMotion() && points.length <= 48;
    const p95AxisIndex = 1;

    return {
      series,
      colors,
      chart: {
        type: 'line',
        height: this.height(),
        toolbar: { show: false },
        zoom: { enabled: false },
        fontFamily: 'Cairo, sans-serif',
        parentHeightOffset: 0,
        animations: { enabled: animate, speed: 500, dynamicAnimation: { enabled: animate, speed: 350 } },
        events: { mounted: sendAnnotationsBack, updated: sendAnnotationsBack },
      },
      annotations: {
        // Ignored by ApexCharts 3.x; sendAnnotationsBack does the real work (BUG-4997).
        position: 'back',
        yaxis: [
          // "Slower than 2 s" zone, behind everything.
          {
            y: P95_WARN_MS, y2: msMax, yAxisIndex: p95AxisIndex,
            fillColor: c.zone, opacity: 1, borderColor: 'transparent',
            label: {
              text: t('slowZone'), position: 'left', textAnchor: 'start', offsetX: 6, offsetY: 20, borderWidth: 0,
              style: { background: 'transparent', color: c.error, fontSize: '11px', fontWeight: 800, fontFamily: 'Cairo, sans-serif' },
            },
          },
          { y: P95_WARN_MS, yAxisIndex: p95AxisIndex, borderColor: c.error, strokeDashArray: 5, opacity: 0.7 },
          { y: P95_GOOD_MS, yAxisIndex: p95AxisIndex, borderColor: c.good, strokeDashArray: 5, opacity: 0.7 },
        ],
      },
      plotOptions: { bar: { columnWidth: points.length > 48 ? '88%' : '58%', borderRadius: 3, borderRadiusApplication: 'end' } },
      stroke: { width: strokeWidths, curve: 'straight', dashArray: dashes },
      fill: { type: 'solid', opacity: 1 },
      markers: { size: markerSizes, strokeWidth: 0, hover: { sizeOffset: 2 } },
      dataLabels: { enabled: false },
      // The page draws its own legend above the chart.
      legend: { show: false },
      grid: {
        show: true,
        borderColor: c.grid,
        strokeDashArray: 0,
        xaxis: { lines: { show: false } },
        yaxis: { lines: { show: true } },
        padding: { left: 8, right: 8, top: 0, bottom: 0 },
      },
      xaxis: {
        // Points without a label are '' (axisLabelsForWidth). 'dataPoints' = one slot per point and
        // keeps ApexCharts' own overlap check on as a safety net; a numeric tickAmount would turn it
        // off and space labels by count instead of by width (BUG-3871).
        categories: axisLabels,
        tickAmount: 'dataPoints',
        labels: { rotate: 0, hideOverlappingLabels: true, trim: false, style: labelStyle },
        axisBorder: { show: true, color: c.grid },
        axisTicks: { show: false },
        tooltip: { enabled: false },
      },
      yaxis: [
        {
          seriesName: requestsName,
          min: 0,
          max: reqMax,
          tickAmount: reqAxis.tickAmount,
          labels: { style: labelStyle, formatter: v => fmtInt(v, lang) },
        },
        {
          seriesName: p95Name,
          opposite: true,
          min: 0,
          max: msMax,
          tickAmount: 4,
          labels: { style: labelStyle, formatter: v => fmtMs(v, lang) },
        },
        ...(showAvg ? [{ seriesName: p95Name, show: false, min: 0, max: msMax } as ApexYAxis] : []),
        ...(showErrors ? [{ seriesName: requestsName, show: false, min: 0, max: reqMax } as ApexYAxis] : []),
      ],
      tooltip: {
        enabled: true,
        shared: true,
        intersect: false,
        custom: ({ dataPointIndex }: { dataPointIndex: number }) => {
          const row = (name: string, color: string, value: string) => `
            <div class="d3-apx-tip-row">
              <span class="d3-apx-tip-dot" style="background:${color}"></span>
              <span class="d3-apx-tip-name">${escapeHtml(name)}</span>
              <span class="d3-apx-tip-value" dir="ltr">${escapeHtml(value)}</span>
            </div>`;
          const i = dataPointIndex;
          return `<div class="d3-apx-tip" dir="${lang === 'en' ? 'ltr' : 'rtl'}">
            <div class="d3-apx-tip-date">${escapeHtml(tipLabels[i] ?? '')}</div>
            ${row(requestsName, c.requests, fmtInt(requests[i], lang))}
            ${row(p95Name, c.p95, fmtMs(p95[i], lang))}
            ${showAvg ? row(avgName, c.avg, fmtMs(avg[i], lang)) : ''}
            ${errors[i] > 0 ? row(errorsName, c.error, fmtInt(errors[i], lang)) : ''}
          </div>`;
        },
      },
    };
  });
}
