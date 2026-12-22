import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, forkJoin, of, throwError, timer } from 'rxjs';
import { catchError, map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RidePricingOption, RidePricingRule, RidePricingRuleCreate } from '../interfaces/ride-pricing.model';
import { sortRules, startOf, toOptions, toPricingRule, toPricingRules } from '../utils/ride-pricing-normalize';

/**
 * TAS-3596: true = the pricing page works on local sample data with no request to the admin API.
 * The relay api/admin/ride/pricing-rules is built, so this stays false.
 */
export const RIDE_PRICING_LOCAL_DATA = false;

export interface RidePricingOptions {
  zones: RidePricingOption[];
  categories: RidePricingOption[];
}

/** What the pricing page needs, from the relay or from local data. */
export abstract class RidePricingApi {
  /** Every version, newest first; zone / category narrow the list. */
  abstract list(zone?: string | null, category?: string | null): Observable<RidePricingRule[]>;
  /** Adds a version (never edits one). */
  abstract create(body: RidePricingRuleCreate): Observable<RidePricingRule>;
  /**
   * Zone and category names for the pickers. Best effort: those lists need RideZones.View, so an
   * admin without it gets empty lists and the page falls back to the codes found in the versions.
   */
  abstract options(): Observable<RidePricingOptions>;
}

@Injectable()
export class RidePricingHttpService extends RidePricingApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/pricing-rules`;
  private zonesUrl = `${environment.apiBaseUrl}/api/admin/ride/zones`;
  private categoriesUrl = `${environment.apiBaseUrl}/api/admin/ride/vehicle-categories`;

  list(zone?: string | null, category?: string | null): Observable<RidePricingRule[]> {
    let params = new HttpParams();
    if (zone) params = params.set('zone', zone);
    if (category) params = params.set('category', category);
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => sortRules(toPricingRules(raw))));
  }

  create(body: RidePricingRuleCreate): Observable<RidePricingRule> {
    return this.http.post<unknown>(this.base, body).pipe(
      // An answer without the version still gives the page what it sent.
      map((raw) => toPricingRule(raw) ?? {
        id: `${body.zoneCode}:${body.categoryKey}:${body.effectiveFromUtc ?? new Date().toISOString()}`,
        ...body,
        createdAtUtc: new Date().toISOString(),
        createdBy: null,
        isCurrent: !body.effectiveFromUtc,
      })
    );
  }

  options(): Observable<RidePricingOptions> {
    return forkJoin({
      zones: this.http.get<unknown>(this.zonesUrl).pipe(map((raw) => toOptions(raw, 'code')), catchError(() => of([]))),
      categories: this.http.get<unknown>(this.categoriesUrl).pipe(map((raw) => toOptions(raw, 'key')), catchError(() => of([]))),
    });
  }
}

// ── Local data ────────────────────────────────────────────────────────────────

const LOCAL_DELAY_MS = 300;
const DAY = 86_400_000;

const ZONES: RidePricingOption[] = [
  { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' },
  { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah' },
];

const CATEGORIES: RidePricingOption[] = [
  { code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: 4 },
  { code: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort', seats: 4 },
  { code: 'family_xl', nameAr: 'عائلي XL', nameEn: 'Family XL', seats: 6 },
  { code: 'luxury', nameAr: 'فاخر', nameEn: 'Luxury', seats: 4 },
];

function seed(now: number): RidePricingRule[] {
  const at = (days: number) => new Date(now + days * DAY).toISOString();
  const r = (zone: string, cat: string, v: [number, number, number, number], from: number, by: string): RidePricingRule => ({
    id: `${zone}:${cat}:${from}`,
    zoneCode: zone,
    categoryKey: cat,
    baseFareHalalas: v[0],
    perKmHalalas: v[1],
    perMinuteHalalas: v[2],
    minimumFareHalalas: v[3],
    effectiveFromUtc: at(from),
    createdAtUtc: at(from - 2),
    createdBy: by,
    isCurrent: false,
  });
  return [
    r('riyadh', 'economy', [500, 175, 30, 1500], 10, 'نورة السبيعي'),
    r('riyadh', 'economy', [500, 150, 30, 1500], -21, 'Super Admin'),
    r('riyadh', 'economy', [450, 150, 25, 1400], -42, 'Super Admin'),
    r('riyadh', 'economy', [400, 140, 25, 1200], -82, 'Super Admin'),
    r('riyadh', 'comfort', [700, 190, 40, 2000], -37, 'نورة السبيعي'),
    r('riyadh', 'comfort', [650, 180, 35, 1800], -82, 'Super Admin'),
    r('riyadh', 'family_xl', [900, 230, 45, 2500], -51, 'Super Admin'),
    r('jeddah', 'economy', [450, 140, 25, 1300], -30, 'Super Admin'),
    r('jeddah', 'comfort', [650, 180, 35, 1800], -30, 'Super Admin'),
  ];
}

const fail = (status: number, errorCode: string) =>
  new HttpErrorResponse({ status, error: { success: false, errorCode, message: errorCode } });

/** In-memory stand-in for the relay (RIDE_PRICING_LOCAL_DATA, and the unit tests). */
@Injectable()
export class RidePricingLocalService extends RidePricingApi {
  private rules: RidePricingRule[] = seed(Date.now());

  list(zone?: string | null, category?: string | null): Observable<RidePricingRule[]> {
    return this.reply(() =>
      this.withCurrent()
        .filter((r) => (!zone || r.zoneCode === zone) && (!category || r.categoryKey === category))
        .map((r) => ({ ...r }))
    );
  }

  create(body: RidePricingRuleCreate): Observable<RidePricingRule> {
    return this.reply(() => {
      const amounts = [body.baseFareHalalas, body.perKmHalalas, body.perMinuteHalalas, body.minimumFareHalalas];
      if (amounts.some((a) => !Number.isInteger(a) || a < 0 || a > 1_000_000) || body.minimumFareHalalas <= 0) {
        throw fail(400, 'PRICING_RULE_VALUE_INVALID');
      }
      if (!ZONES.some((z) => z.code === body.zoneCode)) throw fail(404, 'ZONE_NOT_FOUND');
      if (!CATEGORIES.some((c) => c.code === body.categoryKey)) throw fail(404, 'CATEGORY_NOT_FOUND');
      const now = Date.now();
      if (body.effectiveFromUtc) {
        const t = Date.parse(body.effectiveFromUtc);
        if (Number.isNaN(t) || t < now - 60_000) throw fail(400, 'PRICING_RULE_EFFECTIVE_FROM_INVALID');
      }
      const rule: RidePricingRule = {
        id: `${body.zoneCode}:${body.categoryKey}:${now}`,
        ...body,
        effectiveFromUtc: body.effectiveFromUtc ?? new Date(now).toISOString(),
        createdAtUtc: new Date(now).toISOString(),
        createdBy: 'Super Admin',
        isCurrent: false,
      };
      this.rules.push(rule);
      return { ...this.withCurrent().find((r) => r.id === rule.id)! };
    });
  }

  options(): Observable<RidePricingOptions> {
    return this.reply(() => ({ zones: ZONES.map((z) => ({ ...z })), categories: CATEGORIES.map((c) => ({ ...c })) }));
  }

  /** isCurrent on the newest version of each zone + category that has started. */
  private withCurrent(): RidePricingRule[] {
    const now = Date.now();
    const sorted = sortRules(this.rules.map((r) => ({ ...r, isCurrent: false })));
    const seen = new Set<string>();
    for (const r of sorted) {
      const key = `${r.zoneCode}:${r.categoryKey}`;
      if (!seen.has(key) && startOf(r) <= now) {
        r.isCurrent = true;
        seen.add(key);
      }
    }
    return sorted;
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
