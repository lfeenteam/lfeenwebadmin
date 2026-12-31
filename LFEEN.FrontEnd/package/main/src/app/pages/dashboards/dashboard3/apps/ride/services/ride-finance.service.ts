import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, forkJoin, from, of, throwError, timer } from 'rxjs';
import { catchError, map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RideFinanceDashboard, RideFinanceExportFilter, RideFinanceExportKind, RideFinanceFile, RideFinanceQuery,
} from '../interfaces/ride-finance.model';
import { RidePricingOption } from '../interfaces/ride-pricing.model';
import { toOptions } from '../utils/ride-pricing-normalize';
import { exportFileName, exportRangeProblem, isFinancePeriod, toFinanceDashboard } from '../utils/ride-finance-normalize';
import {
  ADMIN_TRIPS_FILTER_INVALID, CATEGORY_NOT_AVAILABLE, ZONE_NOT_FOUND, readFinanceErrorBody,
} from '../utils/ride-finance-errors';
import { daysInRange, isDay } from '../utils/ride-trips-normalize';

/**
 * TAS-3724: true = the finance pages work on local sample data with no request to the admin API.
 * The relay api/admin/ride/finance-dashboard is live (REL-0878), so this stays false.
 */
export const RIDE_FINANCE_LOCAL_DATA = false;

export interface RideFinanceOptions {
  zones: RidePricingOption[];
  categories: RidePricingOption[];
}

/** What the finance pages need, from the relay or from local data. Read only. */
export abstract class RideFinanceApi {
  /** The overview for a period (A-024). */
  abstract dashboard(query: RideFinanceQuery): Observable<RideFinanceDashboard>;
  /** One CSV report (A-037) and the name to save it under. */
  abstract exportCsv(kind: RideFinanceExportKind, filter: RideFinanceExportFilter): Observable<RideFinanceFile>;
  /**
   * Zone and category names for the report filters. Best effort: those lists need RideZones.View, so
   * an admin without it gets empty lists and the filters are hidden.
   */
  abstract options(): Observable<RideFinanceOptions>;
}

function queryParams(query: RideFinanceQuery): HttpParams {
  let params = new HttpParams().set('period', query.period);
  if (query.period === 'custom') {
    if (query.from) params = params.set('from', query.from);
    if (query.to) params = params.set('to', query.to);
  }
  // TAS-3889: optional, sent only when picked (REL-0942). An older relay ignores them.
  if (query.zone) params = params.set('zone', query.zone);
  if (query.category) params = params.set('category', query.category);
  return params;
}

function exportParams(filter: RideFinanceExportFilter): HttpParams {
  let params = new HttpParams();
  if (filter.from) params = params.set('from', filter.from);
  if (filter.to) params = params.set('to', filter.to);
  if (filter.zone) params = params.set('zone', filter.zone);
  if (filter.category) params = params.set('category', filter.category);
  return params;
}

@Injectable()
export class RideFinanceHttpService extends RideFinanceApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/finance-dashboard`;
  private zonesUrl = `${environment.apiBaseUrl}/api/admin/ride/zones`;
  private categoriesUrl = `${environment.apiBaseUrl}/api/admin/ride/vehicle-categories`;

  dashboard(query: RideFinanceQuery): Observable<RideFinanceDashboard> {
    return this.http.get<unknown>(this.base, { params: queryParams(query) }).pipe(map(toFinanceDashboard));
  }

  exportCsv(kind: RideFinanceExportKind, filter: RideFinanceExportFilter): Observable<RideFinanceFile> {
    return this.http
      .get(`${this.base}/export/${kind}`, { params: exportParams(filter), observe: 'response', responseType: 'blob' })
      .pipe(
        map((res) => ({ blob: res.body ?? new Blob([]), fileName: exportFileName(res.headers.get('Content-Disposition'), kind, filter) })),
        // With responseType 'blob' the JSON error body is a Blob: read it so the page sees the errorCode.
        catchError((err: HttpErrorResponse) =>
          from(readFinanceErrorBody(err?.error)).pipe(
            mergeMap((body) => throwError(() => new HttpErrorResponse({
              status: err?.status ?? 0, statusText: err?.statusText, url: err?.url ?? undefined, headers: err?.headers, error: body,
            })))
          )
        )
      );
  }

  options(): Observable<RideFinanceOptions> {
    return forkJoin({
      zones: this.http.get<unknown>(this.zonesUrl).pipe(map((raw) => toOptions(raw, 'code')), catchError(() => of([]))),
      categories: this.http.get<unknown>(this.categoriesUrl).pipe(map((raw) => toOptions(raw, 'key')), catchError(() => of([]))),
    });
  }
}

// ── Local data ────────────────────────────────────────────────────────────────

const LOCAL_DELAY_MS = 300;
const VAT = 0.15;
const COMMISSION = 0.2;

const ZONES: RidePricingOption[] = [
  { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' },
  { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah' },
  { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' },
];

const CATEGORIES: RidePricingOption[] = [
  { code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: 4 },
  { code: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort', seats: 4 },
  { code: 'family_xl', nameAr: 'عائلي XL', nameEn: 'Family XL', seats: 6 },
];

/** Trips and fare (halalas) per method for one day; a period multiplies it by its days. */
const PER_DAY: Record<string, [number, number]> = { cash: [80, 2_400_000], transfer: [22, 660_000], card: [40, 1_200_000] };

const fail = (status: number, errorCode: string) =>
  new HttpErrorResponse({ status, error: { success: false, errorCode, message: errorCode } });

/** TAS-3889: the relay's answer to an unknown zone / category (the same on the dashboard and the exports). */
function checkZoneCategory(zone: string | null | undefined, category: string | null | undefined): void {
  if (zone && !ZONES.some((z) => z.code === zone)) throw fail(404, ZONE_NOT_FOUND);
  if (category && !CATEGORIES.some((c) => c.code === category)) throw fail(400, CATEGORY_NOT_AVAILABLE);
}

/** The share of the sample data one zone / one category stands for (three of each). */
function filterShare(query: RideFinanceQuery): number {
  return (query.zone ? 1 / ZONES.length : 1) * (query.category ? 1 / CATEGORIES.length : 1);
}

function periodDays(query: RideFinanceQuery): number {
  if (query.period === 'today') return 1;
  if (query.period === 'week') return 7;
  if (query.period === 'month') return 30;
  return daysInRange(query.from!, query.to!);
}

/** In-memory stand-in for the relay (RIDE_FINANCE_LOCAL_DATA, and the unit tests); same checks. */
@Injectable()
export class RideFinanceLocalService extends RideFinanceApi {
  dashboard(query: RideFinanceQuery): Observable<RideFinanceDashboard> {
    return this.reply(() => {
      if (!isFinancePeriod(query.period)) throw fail(400, ADMIN_TRIPS_FILTER_INVALID);
      if (query.period === 'custom' && (!isDay(query.from) || !isDay(query.to) || query.from! > query.to!)) throw fail(400, ADMIN_TRIPS_FILTER_INVALID);
      checkZoneCategory(query.zone, query.category);
      const days = periodDays(query);
      const share = filterShare(query);
      const rows = Object.entries(PER_DAY).map(([key, [trips, fare]]) => {
        const f = Math.round(fare * days * share);
        const ex = Math.round(f / (1 + VAT));
        const com = Math.round(ex * COMMISSION);
        return { key, trips: Math.round(trips * days * share), fare: f, ex, vat: f - ex, com, net: ex - com };
      });
      const sum = (k: 'trips' | 'fare' | 'ex' | 'vat' | 'com' | 'net') => rows.reduce((a, r) => a + r[k], 0);
      const now = new Date().toISOString();
      // Payment links: with a zone / category, captain debt links (no trip) are left out, like the relay.
      const links = { paid: Math.round(28 * days * share), pending: query.zone || query.category ? 1 : 3, failed: Math.round(2 * days * share) };
      const linkCount = links.paid + links.pending + links.failed;
      const ledger = { owedByDriversHalalas: 150_000, driversOwing: 12, owedToDriversHalalas: 980_000, driversOwed: 34 };
      return toFinanceDashboard({
        period: query.period, fromUtc: null, toUtc: now, generatedAtUtc: now,
        money: {
          completedTrips: sum('trips'), fareHalalas: sum('fare'), fareExcludingVatHalalas: sum('ex'),
          vatHalalas: sum('vat'), commissionHalalas: sum('com'), driverNetHalalas: sum('net'),
          averageCommissionPercent: sum('ex') > 0 ? Math.round((sum('com') / sum('ex')) * 1000) / 10 : null,
        },
        byPaymentMethod: rows.map((r) => ({
          paymentMethodKey: r.key, completedTrips: r.trips, fareHalalas: r.fare, commissionHalalas: r.com, driverNetHalalas: r.net,
        })),
        // The ledgers and the riders' debts stay an unfiltered snapshot of now, like the relay.
        ledger: { ...ledger, netHalalas: ledger.owedToDriversHalalas - ledger.owedByDriversHalalas },
        riderDebts: {
          openAmountHalalas: 75_000, openCount: 9,
          byReason: [
            { reasonKey: 'trip_balance', amountHalalas: 45_000, count: 5 },
            { reasonKey: 'cancellation_fee', amountHalalas: 20_000, count: 3 },
            { reasonKey: 'trip_fare', amountHalalas: 10_000, count: 1 },
          ],
        },
        electronicPayments: {
          paidHalalas: links.paid * 11_429, paidCount: links.paid, pendingHalalas: links.pending * 5_000, pendingCount: links.pending,
          failedHalalas: links.failed * 4_000, failedCount: links.failed,
          paidRatePercent: linkCount > 0 ? Math.round((links.paid / linkCount) * 1000) / 10 : null,
        },
        // TAS-4090: refunds sent in the period.
        refunds: {
          cardRefundedHalalas: Math.round(12_000 * days * share),
          pointsRefundedHalalas: Math.round(3_000 * days * share),
          captainBorneHalalas: Math.round(1_500 * days * share),
        },
      });
    });
  }

  exportCsv(kind: RideFinanceExportKind, filter: RideFinanceExportFilter): Observable<RideFinanceFile> {
    return this.reply(() => {
      if ((filter.from || filter.to) && exportRangeProblem(filter.from, filter.to)) throw fail(400, ADMIN_TRIPS_FILTER_INVALID);
      checkZoneCategory(filter.zone, filter.category);
      const header: Record<RideFinanceExportKind, string> = {
        trips: 'trip_id,completed_at_utc,category,payment_method,fare_halalas,fare_excluding_vat_halalas,vat_halalas,commission_halalas,driver_net_halalas',
        ledger: 'driver_id,kind,amount_halalas,trip_id,occurred_at_utc,reference,note,created_by',
        'rider-debts': 'debt_id,trip_id,reason,status,amount_halalas,paid_halalas,remaining_halalas,created_at_utc',
        payments: 'payment_id,purpose,status,amount_halalas,created_at_utc,paid_at_utc',
      };
      const blob = new Blob([String.fromCharCode(0xfeff) + header[kind] + '\r\n'], { type: 'text/csv;charset=utf-8' });
      return { blob, fileName: exportFileName(null, kind, filter) };
    });
  }

  options(): Observable<RideFinanceOptions> {
    return this.reply(() => ({ zones: ZONES.map((z) => ({ ...z })), categories: CATEGORIES.map((c) => ({ ...c })) }));
  }

  private reply<T>(work: () => T): Observable<T> {
    return timer(LOCAL_DELAY_MS).pipe(
      mergeMap(() => defer(() => {
        try {
          return of(work());
        } catch (err) {
          return throwError(() => err);
        }
      }))
    );
  }
}
