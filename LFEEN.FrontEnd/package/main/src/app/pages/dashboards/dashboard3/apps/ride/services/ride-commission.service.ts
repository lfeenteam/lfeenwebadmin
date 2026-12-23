import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, forkJoin, of, throwError, timer } from 'rxjs';
import { catchError, map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_COMMISSION_RULES, RideCommissionList, RideCommissionPreview, RideCommissionRule, RideCommissionRuleCreate, RideCommissionScope,
} from '../interfaces/ride-commission.model';
import { RidePricingOption } from '../interfaces/ride-pricing.model';
import { toOptions } from '../utils/ride-pricing-normalize';
import {
  commissionBreakdown, commissionStartOf, resolveCommissionRule, scopeId, scopeOf, sortCommissionRules, toCommissionList,
  toCommissionPreview, toCommissionRule,
} from '../utils/ride-commission-normalize';

/**
 * TAS-3687: true = the commission page works on local sample data with no request to the admin API.
 * The relay api/admin/ride/commission-rules is built (TAS-3683), so this stays false.
 */
export const RIDE_COMMISSION_LOCAL_DATA = false;

export interface RideCommissionOptions {
  zones: RidePricingOption[];
  categories: RidePricingOption[];
}

export interface RideCommissionFilter {
  zone?: string | null;
  category?: string | null;
  scope?: RideCommissionScope | null;
}

/** What the commission page needs, from the relay or from local data. */
export abstract class RideCommissionApi {
  /** Every version of every scope (the filters narrow it), and whether a platform default runs. */
  abstract list(filter?: RideCommissionFilter): Observable<RideCommissionList>;
  /** Adds a version of a scope (never edits one). */
  abstract create(body: RideCommissionRuleCreate): Observable<RideCommissionRule | null>;
  /** How a trip at this fare in this zone + category is charged now. */
  abstract preview(zone: string, category: string, fareHalalas: number): Observable<RideCommissionPreview | null>;
  /**
   * Zone and category names for the matrix and the pickers. Best effort: those lists need
   * RideZones.View, so an admin without it gets empty lists and the page uses the codes in the rules.
   */
  abstract options(): Observable<RideCommissionOptions>;
}

@Injectable()
export class RideCommissionHttpService extends RideCommissionApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/commission-rules`;
  private zonesUrl = `${environment.apiBaseUrl}/api/admin/ride/zones`;
  private categoriesUrl = `${environment.apiBaseUrl}/api/admin/ride/vehicle-categories`;

  list(filter: RideCommissionFilter = {}): Observable<RideCommissionList> {
    let params = new HttpParams();
    if (filter.zone) params = params.set('zone', filter.zone);
    if (filter.category) params = params.set('category', filter.category);
    if (filter.scope) params = params.set('scope', filter.scope);
    return this.http.get<unknown>(this.base, { params }).pipe(map(toCommissionList));
  }

  create(body: RideCommissionRuleCreate): Observable<RideCommissionRule | null> {
    return this.http.post<unknown>(this.base, body).pipe(map(toCommissionRule));
  }

  preview(zone: string, category: string, fareHalalas: number): Observable<RideCommissionPreview | null> {
    const params = new HttpParams().set('zone', zone).set('category', category).set('fareHalalas', String(Math.round(fareHalalas)));
    return this.http.get<unknown>(`${this.base}/preview`, { params }).pipe(map(toCommissionPreview));
  }

  options(): Observable<RideCommissionOptions> {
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
  { code: 'makkah', nameAr: 'مكة المكرمة', nameEn: 'Makkah' },
  { code: 'madinah', nameAr: 'المدينة المنورة', nameEn: 'Madinah' },
  { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' },
  { code: 'khobar', nameAr: 'الخبر', nameEn: 'Khobar' },
];

const CATEGORIES: RidePricingOption[] = [
  { code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: 4 },
  { code: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort', seats: 4 },
  { code: 'family_xl', nameAr: 'عائلي XL', nameEn: 'Family XL', seats: 6 },
  { code: 'luxury', nameAr: 'فاخر', nameEn: 'Luxury', seats: 4 },
  { code: 'electric', nameAr: 'كهربائية', nameEn: 'Electric', seats: 4 },
];

function seed(now: number): RideCommissionRule[] {
  const at = (days: number) => new Date(now + days * DAY).toISOString();
  const r = (
    zone: string | null, cat: string | null, version: number, percent: number,
    amounts: [number, number, number | null], from: number, by: string,
  ): RideCommissionRule => {
    const scopeKey = scopeOf(zone, cat);
    return {
      id: `${scopeKey}:${zone ?? ''}:${cat ?? ''}:${version}`,
      scopeKey, zoneCode: zone, categoryKey: cat, version, percent,
      fixedHalalas: amounts[0], minimumHalalas: amounts[1], maximumHalalas: amounts[2],
      effectiveFromUtc: at(from), createdAtUtc: at(from - 1), createdBy: by, isCurrent: false,
    };
  };
  return [
    r(null, null, 2, 15, [0, 0, null], -3, 'سارة القحطاني'),
    r(null, null, 1, 12, [0, 0, null], -52, 'Super Admin'),
    r('jeddah', null, 1, 13, [0, 300, null], -52, 'Super Admin'),
    r('dammam', null, 1, 14, [0, 0, null], 23, 'سارة القحطاني'),
    r(null, 'luxury', 2, 18, [0, 1000, 5000], -13, 'نورة السبيعي'),
    r(null, 'luxury', 1, 20, [0, 1000, null], -52, 'Super Admin'),
    r('riyadh', 'economy', 2, 10, [100, 400, null], 9, 'سارة القحطاني'),
    r('riyadh', 'economy', 1, 10, [100, 500, null], -52, 'admin-key'),
    r('riyadh', 'comfort', 1, 12, [0, 0, null], -52, 'Super Admin'),
  ];
}

const fail = (status: number, errorCode: string) =>
  new HttpErrorResponse({ status, error: { success: false, errorCode, message: errorCode } });

/** In-memory stand-in for the relay (RIDE_COMMISSION_LOCAL_DATA, and the unit tests); same checks. */
@Injectable()
export class RideCommissionLocalService extends RideCommissionApi {
  private rules: RideCommissionRule[] = seed(Date.now());

  list(filter: RideCommissionFilter = {}): Observable<RideCommissionList> {
    return this.reply(() => {
      const all = this.withCurrent();
      return {
        hasPlatformDefault: all.some((r) => r.scopeKey === 'platform' && r.isCurrent),
        items: all
          .filter((r) => (!filter.zone || r.zoneCode === filter.zone) && (!filter.category || r.categoryKey === filter.category) && (!filter.scope || r.scopeKey === filter.scope))
          .map((r) => ({ ...r })),
      };
    });
  }

  create(body: RideCommissionRuleCreate): Observable<RideCommissionRule | null> {
    return this.reply(() => {
      const amounts = [body.fixedHalalas, body.minimumHalalas, body.maximumHalalas ?? 0];
      const pctOk = Number.isFinite(body.percent) && body.percent >= 0 && body.percent <= 100 && Math.round(body.percent * 100) === body.percent * 100;
      if (!pctOk || amounts.some((a) => !Number.isInteger(a) || a < 0 || a > 1_000_000)) throw fail(400, 'COMMISSION_RULE_VALUE_INVALID');
      if (body.maximumHalalas !== null && body.maximumHalalas < body.minimumHalalas) throw fail(400, 'COMMISSION_RULE_MAX_BELOW_MIN');
      const zone = body.zoneCode?.toLowerCase() || null;
      const cat = body.categoryKey?.toLowerCase() || null;
      if (zone && !ZONES.some((z) => z.code === zone)) throw fail(404, 'ZONE_NOT_FOUND');
      if (cat && !CATEGORIES.some((c) => c.code === cat)) throw fail(404, 'CATEGORY_NOT_FOUND');
      const now = Date.now();
      if (body.effectiveFromUtc) {
        const t = Date.parse(body.effectiveFromUtc);
        if (Number.isNaN(t) || t < now - 60_000) throw fail(400, 'COMMISSION_RULE_EFFECTIVE_FROM_INVALID');
      }
      const scopeKey = scopeOf(zone, cat);
      const version = 1 + this.rules.filter((r) => r.scopeKey === scopeKey && r.zoneCode === zone && r.categoryKey === cat).reduce((m, r) => Math.max(m, r.version), 0);
      const rule: RideCommissionRule = {
        id: `${scopeKey}:${zone ?? ''}:${cat ?? ''}:${version}`,
        scopeKey, zoneCode: zone, categoryKey: cat, version,
        percent: body.percent, fixedHalalas: body.fixedHalalas, minimumHalalas: body.minimumHalalas, maximumHalalas: body.maximumHalalas,
        effectiveFromUtc: body.effectiveFromUtc ?? new Date(now).toISOString(),
        createdAtUtc: new Date(now).toISOString(), createdBy: 'Super Admin', isCurrent: false,
      };
      this.rules.push(rule);
      return { ...this.withCurrent().find((r) => r.id === rule.id)! };
    });
  }

  preview(zone: string, category: string, fareHalalas: number): Observable<RideCommissionPreview | null> {
    return this.reply(() => {
      const rule = resolveCommissionRule(this.withCurrent().filter((r) => r.isCurrent), zone, category);
      const b = commissionBreakdown(fareHalalas, rule);
      return {
        ruleId: rule?.id ?? null, ruleScopeKey: rule?.scopeKey ?? null, ruleVersion: rule?.version ?? null,
        fareHalalas: b.fareHalalas, fareExcludingVatHalalas: b.fareExcludingVatHalalas, vatHalalas: b.vatHalalas,
        vatPercent: RIDE_COMMISSION_RULES.vatPercent, commissionHalalas: b.commissionHalalas, driverNetHalalas: b.driverNetHalalas,
      };
    });
  }

  options(): Observable<RideCommissionOptions> {
    return this.reply(() => ({ zones: ZONES.map((z) => ({ ...z })), categories: CATEGORIES.map((c) => ({ ...c })) }));
  }

  /** isCurrent on the highest version of each scope that has started (the relay's rule). */
  private withCurrent(): RideCommissionRule[] {
    const now = Date.now();
    const sorted = sortCommissionRules(this.rules.map((r) => ({ ...r, isCurrent: false })));
    const seen = new Set<string>();
    for (const r of sorted) {
      const key = scopeId(r);
      if (!seen.has(key) && commissionStartOf(r) <= now) {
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
