import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subject, firstValueFrom, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { SingleDateCalendarComponent } from '../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import { RidePricingOption } from '../../interfaces/ride-pricing.model';
import {
  RIDE_FINANCE_EXPORTS, RIDE_FINANCE_RULES, RideFinanceDashboard, RideFinanceExportFilter, RideFinanceExportKind, RideFinanceFile,
} from '../../interfaces/ride-finance.model';
import { RIDE_FINANCE_LOCAL_DATA, RideFinanceApi } from '../../services/ride-finance.service';
import { RideFinanceError, parseRideFinanceError } from '../../utils/ride-finance-errors';
import { defaultExportFileName, exportRangeProblem, percentOf, percentText, reportsQuery, sar } from '../../utils/ride-finance-normalize';
import { daysInRange, riyadhToday, shiftDay } from '../../utils/ride-trips-normalize';

type DownloadState = 'idle' | 'busy' | 'done';

interface ReportView {
  kind: RideFinanceExportKind;
  icon: string;
  columns: string[];
}

/** The four reports, in the design's order, with the columns each file carries (the relay's contract). */
export const RIDE_FINANCE_REPORTS: ReportView[] = [
  {
    kind: 'trips', icon: 'car',
    columns: ['trip_id', 'completed_at_utc', 'category', 'payment_method', 'fare_halalas', 'fare_excluding_vat_halalas', 'vat_halalas', 'commission_halalas', 'driver_net_halalas'],
  },
  {
    kind: 'ledger', icon: 'scale',
    columns: ['driver_id', 'kind', 'amount_halalas', 'trip_id', 'occurred_at_utc', 'reference', 'note', 'created_by'],
  },
  {
    kind: 'rider-debts', icon: 'receipt',
    columns: ['debt_id', 'trip_id', 'reason', 'status', 'amount_halalas', 'paid_halalas', 'remaining_halalas', 'created_at_utc'],
  },
  {
    kind: 'payments', icon: 'link',
    columns: ['payment_id', 'purpose', 'status', 'amount_halalas', 'created_at_utc', 'paid_at_utc'],
  },
];

/**
 * TAS-3724 (design A-037): Lfeen Ride's financial reports. One range (+ zone / category) for four CSV
 * files the relay builds (UTF-8 with BOM, headers in the admin's language), and the fare by payment
 * method for the same range, zone and category (TAS-3889). Read only (RideFinance.View).
 */
@Component({
  selector: 'app-ride-finance-reports',
  standalone: true,
  imports: [RouterLink, MatMenuModule, TranslateModule, TablerIconsModule, SingleDateCalendarComponent, RideRiyalComponent],
  templateUrl: './ride-finance-reports.component.html',
  styleUrl: './ride-finance-reports.component.scss',
})
export class RideFinanceReportsComponent {
  private api = inject(RideFinanceApi);
  private route = inject(ActivatedRoute);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private document = inject(DOCUMENT);
  private destroyRef = inject(DestroyRef);

  readonly localData = RIDE_FINANCE_LOCAL_DATA;
  readonly reports = RIDE_FINANCE_EXPORTS.map((k) => RIDE_FINANCE_REPORTS.find((r) => r.kind === k)!);
  readonly maxDays = RIDE_FINANCE_RULES.exportMaxDays;
  readonly sar = sar;
  readonly percentText = percentText;

  readonly today = signal(riyadhToday());
  readonly from = signal(shiftDay(riyadhToday(), -(RIDE_FINANCE_RULES.exportDefaultDays - 1)));
  readonly to = signal(riyadhToday());
  readonly zone = signal<string | null>(null);
  readonly category = signal<string | null>(null);
  readonly zones = signal<RidePricingOption[]>([]);
  readonly categories = signal<RidePricingOption[]>([]);

  /** The report the overview's links point at (?report=), outlined on arrival. */
  readonly focused = signal<RideFinanceExportKind | null>(null);
  readonly downloads = signal<Record<string, DownloadState>>({});
  readonly downloadingAll = signal(false);
  /** A relay refusal (unknown zone, bad range), shown under the filters. */
  readonly filterError = signal<RideFinanceError | null>(null);
  /** The page itself can't work: Ride not configured, or no RideFinance.View. */
  readonly blocked = signal<'unavailable' | 'forbidden' | null>(null);

  readonly summary = signal<RideFinanceDashboard | null>(null);
  readonly summaryStatus = signal<'loading' | 'ready' | 'error'>('loading');
  private summary$ = new Subject<RideFinanceExportFilter>();

  readonly rangeProblem = computed(() => exportRangeProblem(this.from(), this.to()));
  readonly days = computed(() => (this.rangeProblem() ? 0 : daysInRange(this.from(), this.to())));

  readonly filter = computed<RideFinanceExportFilter>(() => ({
    from: this.from(), to: this.to(), zone: this.zone(), category: this.category(),
  }));

  readonly hasZoneOrCategory = computed(() => !!this.zone() || !!this.category());

  readonly methodBars = computed(() => {
    const d = this.summary();
    if (!d) return [];
    const max = Math.max(0, ...d.byPaymentMethod.map((m) => m.fareHalalas));
    return [...d.byPaymentMethod]
      .sort((a, b) => b.fareHalalas - a.fareHalalas)
      .map((m) => ({ ...m, width: max > 0 ? (m.fareHalalas / max) * 100 : 0, share: percentOf(m.fareHalalas, d.money.fareHalalas) }));
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const report = params.get('report') as RideFinanceExportKind | null;
      this.focused.set(report && RIDE_FINANCE_EXPORTS.includes(report) ? report : null);
    });

    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((o) => {
      this.zones.set(o.zones);
      this.categories.set(o.categories);
    });

    this.summary$
      .pipe(
        switchMap((filter) => {
          this.summaryStatus.set('loading');
          // TAS-3889: the chart follows the zone and category too, like the four files.
          return this.api.dashboard(reportsQuery(filter)).pipe(
            map((d) => ({ d, err: null as RideFinanceError | null })),
            catchError((err) => of({ d: null, err: parseRideFinanceError(err) }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ d, err }) => {
        if (d) {
          this.summary.set(d);
          this.summaryStatus.set('ready');
          return;
        }
        if (err?.target === 'unavailable' || err?.target === 'forbidden') this.blocked.set(err.target);
        else if (err?.target === 'filter') {
          // A refused zone / category: say why under the filters, and drop the figures of the previous
          // filter so the chart never shows one zone's money under another zone's name.
          this.filterError.set(err);
          this.summary.set(null);
        }
        this.summaryStatus.set('error');
      });
    this.loadSummary();
  }

  onDate(which: 'from' | 'to', value: string): void {
    (which === 'from' ? this.from : this.to).set(value);
    this.filterError.set(null);
    if (!this.rangeProblem()) this.loadSummary();
  }

  setZone(code: string | null): void {
    if (code === this.zone()) return;
    this.zone.set(code);
    this.filterError.set(null);
    this.loadSummary();
  }

  setCategory(code: string | null): void {
    if (code === this.category()) return;
    this.category.set(code);
    this.filterError.set(null);
    this.loadSummary();
  }

  loadSummary(): void {
    if (this.rangeProblem()) return;
    this.summary$.next(this.filter());
  }

  /** What the chart covers: the picked zone / category, else all of them. */
  chartScope(): string {
    const zone = this.zone();
    const category = this.category();
    if (!zone && !category) return this.translate.instant('d3.ride.finance.reports.allZonesCategories');
    const z = zone ? this.zoneName(zone) : this.translate.instant('d3.ride.finance.reports.allZones');
    const c = category ? this.categoryName(category) : this.translate.instant('d3.ride.finance.reports.allCategories');
    return `${z} · ${c}`;
  }

  stateOf(kind: RideFinanceExportKind): DownloadState {
    return this.downloads()[kind] ?? 'idle';
  }

  fileNameOf(kind: RideFinanceExportKind): string {
    return defaultExportFileName(kind, this.filter());
  }

  optionName(o: RidePricingOption | undefined, code: string | null): string {
    if (!code) return '';
    if (!o) return code;
    return (this.translate.currentLang === 'en' ? o.nameEn || o.nameAr : o.nameAr || o.nameEn) || o.code;
  }

  zoneName = (code: string | null) => this.optionName(this.zones().find((z) => z.code === code), code);
  categoryName = (code: string | null) => this.optionName(this.categories().find((c) => c.code === code), code);

  dayLabel(day: string): string {
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  }

  isEnglish(): boolean {
    return this.translate.currentLang === 'en';
  }

  methodName(key: string): string {
    const k = `d3.ride.finance.methods.${key}`;
    const t = this.translate.instant(k);
    return t === k ? key : t;
  }

  /** One report: the file is saved under the relay's name; a refusal shows under the filters. */
  async download(kind: RideFinanceExportKind): Promise<boolean> {
    if (this.rangeProblem() || this.stateOf(kind) === 'busy') return false;
    this.setState(kind, 'busy');
    this.filterError.set(null);
    try {
      const file = await firstValueFrom(this.api.exportCsv(kind, this.filter()));
      this.save(file);
      this.setState(kind, 'done');
      setTimeout(() => this.stateOf(kind) === 'done' && this.setState(kind, 'idle'), 2500);
      return true;
    } catch (err) {
      const e = parseRideFinanceError(err);
      this.setState(kind, 'idle');
      if (e.target === 'unavailable' || e.target === 'forbidden') this.blocked.set(e.target);
      else if (e.target === 'filter') this.filterError.set(e);
      else this.toastr.error(this.translate.instant(e.messageKey));
      return false;
    }
  }

  /** The four files one after the other; stops at the first refusal (the same filters would fail again). */
  async downloadAll(): Promise<void> {
    if (this.downloadingAll() || this.rangeProblem()) return;
    this.downloadingAll.set(true);
    try {
      for (const r of this.reports) {
        if (!(await this.download(r.kind))) break;
      }
    } finally {
      this.downloadingAll.set(false);
    }
  }

  private setState(kind: RideFinanceExportKind, state: DownloadState): void {
    this.downloads.update((s) => ({ ...s, [kind]: state }));
  }

  private save(file: RideFinanceFile): void {
    const url = URL.createObjectURL(file.blob);
    const a = this.document.createElement('a');
    a.href = url;
    a.download = file.fileName;
    this.document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
