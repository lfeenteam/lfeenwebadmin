import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { appLocale, formatAppNumber } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { SingleDateCalendarComponent } from '../all-bookings/components/single-date-calendar/single-date-calendar.component';
import { SearchDemandService } from '../../services/search-demand.service';
import { transportErrorMessage } from '../../utils/transport-error.util';
import {
  SEARCH_DEMAND_MAX_DAYS, SEARCH_DEMAND_PERIOD_INVALID, SearchDemandCity, SearchDemandReport, SearchDemandStats,
  addDays, availabilityGap, isOutsideCities, lastDays, periodDays, riyadhToday,
} from './search-demand.model';

type PresetDays = 7 | 30 | 90;

/** Why the report couldn't load — each has its own message. */
type LoadError = 'period' | 'forbidden' | 'generic';

@Component({
  selector: 'app-search-demand',
  standalone: true,
  imports: [
    CommonModule, TablerIconsModule, TranslateModule, MatMenuModule, MatTooltipModule,
    DashboardEmptyComponent, DashboardLoadingComponent, SingleDateCalendarComponent, AppPluralPipe,
  ],
  templateUrl: './search-demand.component.html',
  styleUrls: ['./search-demand.component.scss'],
})
export class SearchDemandComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(SearchDemandService);
  private translate = inject(TranslateService);

  readonly presets: PresetDays[] = [7, 30, 90];
  readonly maxDays = SEARCH_DEMAND_MAX_DAYS;

  /** The period on screen; null until the first reply fills it (the API picks the last 30 days). */
  from: string | null = null;
  to: string | null = null;
  today = riyadhToday();

  report: SearchDemandReport | null = null;
  loading = false;
  loadError: LoadError | null = null;
  /** Message sent with a 400 / transport error, shown under the error title. */
  errorDetail: string | null = null;

  /** Rows whose details are open, by rowKey. */
  openKeys = new Set<string>();

  private loadSub?: Subscription;

  ngOnInit(): void {
    this.load();
  }

  // ── Period ──────────────────────────────────────────────────────────────

  /** The preset matching the period on screen, if any. */
  get activePreset(): PresetDays | null {
    if (!this.from || !this.to || this.to !== this.today) return null;
    return this.presets.find(d => periodDays(this.from!, this.to!) === d) ?? null;
  }

  get periodLength(): number | null {
    return this.from && this.to ? periodDays(this.from, this.to) : null;
  }

  setPreset(days: PresetDays): void {
    this.today = riyadhToday();
    const range = lastDays(days, this.today);
    this.applyPeriod(range.from, range.to);
  }

  /** Earliest "from" the calendar offers: keeps the period within 366 days of "to". */
  get fromMin(): string | null {
    return this.to ? addDays(this.to, -(SEARCH_DEMAND_MAX_DAYS - 1)) : null;
  }

  get fromMax(): string {
    return this.to && this.to < this.today ? this.to : this.today;
  }

  get toMin(): string | null {
    return this.from;
  }

  /** Latest "to": today, or 366 days after "from" if that's sooner. */
  get toMax(): string {
    if (!this.from) return this.today;
    const cap = addDays(this.from, SEARCH_DEMAND_MAX_DAYS - 1);
    return cap < this.today ? cap : this.today;
  }

  onFromPicked(day: string): void {
    // The calendar already keeps it within range; this only guards a stale "to".
    let to = this.to ?? this.today;
    if (to < day) to = day;
    if (periodDays(day, to) > SEARCH_DEMAND_MAX_DAYS) to = addDays(day, SEARCH_DEMAND_MAX_DAYS - 1);
    this.applyPeriod(day, to);
  }

  onToPicked(day: string): void {
    let from = this.from ?? day;
    if (from > day) from = day;
    if (periodDays(from, day) > SEARCH_DEMAND_MAX_DAYS) from = addDays(day, -(SEARCH_DEMAND_MAX_DAYS - 1));
    this.applyPeriod(from, day);
  }

  private applyPeriod(from: string, to: string): void {
    if (from === this.from && to === this.to && !this.loadError) return;
    this.from = from;
    this.to = to;
    this.load();
  }

  // ── Loading ─────────────────────────────────────────────────────────────

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    this.today = riyadhToday();
    this.loadSub = this.service.getReport({ from: this.from, to: this.to })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          // The template relies on the lists being arrays; an empty city may omit them.
          res.cities = (res.cities ?? []).map(c => ({
            ...c,
            topCheckInDates: c.topCheckInDates ?? [],
            topPlaces: c.topPlaces ?? [],
            districts: c.districts ?? [],
          }));
          res.totals = res.totals ?? { searches: 0, zeroResultSearches: 0, noUnitsInAreaSearches: 0, zeroResultShare: 0, averageResults: 0 };
          this.report = res;
          // The first request goes without a period: show the one the API picked.
          this.from = res.from || this.from;
          this.to = res.to || this.to;
          this.openKeys.clear();
          this.loading = false;
        },
        error: (err: HttpErrorResponse) => {
          this.report = null;
          this.loading = false;
          this.setError(err);
        },
      });
  }

  private setError(err: HttpErrorResponse): void {
    const code = err?.error?.errorCode ?? err?.error?.code;
    if (err?.status === 400 && code === SEARCH_DEMAND_PERIOD_INVALID) {
      this.loadError = 'period';
      this.errorDetail = err?.error?.message ?? null;
      return;
    }
    if (err?.status === 403) {
      this.loadError = 'forbidden';
      return;
    }
    this.loadError = 'generic';
    this.errorDetail = transportErrorMessage(err, this.translate);
  }

  get errorTitleKey(): string {
    switch (this.loadError) {
      case 'period': return 'd3.searchDemand.errors.periodTitle';
      case 'forbidden': return 'd3.searchDemand.errors.forbiddenTitle';
      default: return 'd3.searchDemand.errors.loadTitle';
    }
  }

  get errorDescKey(): string {
    switch (this.loadError) {
      case 'period': return 'd3.searchDemand.errors.periodDesc';
      case 'forbidden': return 'd3.searchDemand.errors.forbiddenDesc';
      default: return 'd3.searchDemand.errors.loadDesc';
    }
  }

  /** Back to the API's default (last 30 days) after a rejected period. */
  resetPeriod(): void {
    this.from = null;
    this.to = null;
    this.load();
  }

  // ── Table ───────────────────────────────────────────────────────────────

  get cities(): SearchDemandCity[] {
    return this.report?.cities ?? [];
  }

  /** Nothing searched in the period at all. */
  get isEmpty(): boolean {
    return !!this.report && !this.report.totals?.searches && this.cities.length === 0;
  }

  rowKey(city: SearchDemandCity): string {
    return isOutsideCities(city) ? 'outside' : `city-${city.cityId}`;
  }

  isOutside(city: SearchDemandCity): boolean {
    return isOutsideCities(city);
  }

  isOpen(city: SearchDemandCity): boolean {
    return this.openKeys.has(this.rowKey(city));
  }

  /** id of the row's details, which its expand button controls. */
  detailId(city: SearchDemandCity): string {
    return `sd-detail-${this.rowKey(city)}`;
  }

  toggle(city: SearchDemandCity): void {
    const key = this.rowKey(city);
    if (this.openKeys.has(key)) this.openKeys.delete(key);
    else this.openKeys.add(key);
  }

  cityName(city: SearchDemandCity): string {
    const en = this.translate.currentLang === 'en';
    const name = (en ? city.cityNameEn : city.cityNameAr) || city.cityNameAr || city.cityNameEn;
    if (name?.trim()) return name;
    return this.translate.instant(isOutsideCities(city) ? 'd3.searchDemand.outsideCities' : 'd3.searchDemand.unknownCity');
  }

  gap(stats: SearchDemandStats): number {
    return availabilityGap(stats);
  }

  /** Bar width for a count, against the largest in its list. */
  barPct(value: number, max: number): number {
    return max > 0 ? Math.max(4, Math.round((value / max) * 100)) : 0;
  }

  maxOf(items: { searches: number }[]): number {
    return items.reduce((m, i) => Math.max(m, i.searches ?? 0), 0);
  }

  /** From this share of zero-result searches the bar turns red. */
  readonly highShare = 0.5;

  /** Who should act on a row's zero results: sales (no units there) or merchants (units unavailable). */
  owner(stats: SearchDemandStats): 'sales' | 'merchants' | null {
    if (!stats.zeroResultSearches) return null;
    return stats.noUnitsInAreaSearches >= this.gap(stats) ? 'sales' : 'merchants';
  }

  // ── Formatting ──────────────────────────────────────────────────────────

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  fmt(n: number | null | undefined): string {
    return formatAppNumber(n ?? 0, this.translate.currentLang);
  }

  pct(share: number | null | undefined): string {
    return formatAppNumber(share ?? 0, this.translate.currentLang, { style: 'percent', maximumFractionDigits: 1 });
  }

  avg(n: number | null | undefined): string {
    return formatAppNumber(n ?? 0, this.translate.currentLang, { maximumFractionDigits: 1 });
  }

  /**
   * "2026-12-11" as a calendar day — built in UTC so no time zone can move it.
   * full: "11 ديسمبر 2026" · dayMonth: "11 ديسمبر" · weekday: "الخميس".
   */
  fmtDay(plain: string | null | undefined, mode: 'full' | 'dayMonth' | 'weekday' = 'full'): string {
    if (!plain) return '—';
    const [y, m, d] = plain.split('-').map(Number);
    if (!y || !m || !d) return plain;
    const options: Intl.DateTimeFormatOptions =
      mode === 'weekday' ? { weekday: 'long' }
      : mode === 'dayMonth' ? { day: 'numeric', month: 'long' }
      : { day: 'numeric', month: 'long', year: 'numeric' };
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(appLocale(this.translate.currentLang), { timeZone: 'UTC', ...options });
  }
}
