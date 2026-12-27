import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RideDebtLimitValues, RideDebtLimits, RideDriverLedger, RideLedgerAdjustmentBody, RideLedgerDriver, RideLedgerFilter,
  RideLedgerPaymentBody, RideMoneyPage, RideRiderDebt, RideRiderDebtDecideBody, RideRiderDebtFilter, RideRiderDebtList,
  RideRiderDebtPaymentBody, RideTripFeeRule, RideTripFeeRuleBody,
} from '../interfaces/ride-money.model';
import {
  toDebtLimits, toDriverLedger, toLedgerDrivers, toRiderDebt, toRiderDebtList, toTripFeeRule, toTripFeeRules,
} from '../utils/ride-money-normalize';
import { RidePricingOption } from '../interfaces/ride-pricing.model';
import { toOptions } from '../utils/ride-pricing-normalize';

export interface RideMoneyOptions {
  zones: RidePricingOption[];
  categories: RidePricingOption[];
}

/** A rider debt as a write answers it: the debt (when the relay sends it) and the duplicate flag. */
export interface RideRiderDebtWrite {
  debt: RideRiderDebt | null;
  alreadyRecorded: boolean;
}

/**
 * TAS-3709: «صندوق لفين رايد المالي» and the trip fee rules (TAS-3685), through the admin API relay
 * (api/admin/ride/…), which forwards to Ride with the admin key and adds X-Admin-Name itself.
 * RideFinance.View / .Manage; the fee rules use RidePricing.View / .Manage.
 */
export abstract class RideMoneyApi {
  abstract drivers(filter: RideLedgerFilter, page: number, pageSize: number): Observable<RideMoneyPage<RideLedgerDriver>>;
  abstract ledger(driverId: string, page: number, pageSize: number): Observable<RideDriverLedger>;
  abstract addPayment(driverId: string, body: RideLedgerPaymentBody): Observable<RideDriverLedger>;
  abstract addAdjustment(driverId: string, body: RideLedgerAdjustmentBody): Observable<RideDriverLedger>;

  abstract riderDebts(status: RideRiderDebtFilter, page: number, pageSize: number): Observable<RideRiderDebtList>;
  abstract riderDebt(debtId: string): Observable<RideRiderDebt | null>;
  abstract payRiderDebt(debtId: string, body: RideRiderDebtPaymentBody): Observable<RideRiderDebtWrite>;
  abstract decideRiderDebt(debtId: string, body: RideRiderDebtDecideBody): Observable<RideRiderDebtWrite>;

  abstract limits(): Observable<RideDebtLimits>;
  abstract savePlatformLimit(body: RideDebtLimitValues): Observable<RideDebtLimits>;
  abstract saveZoneLimit(zoneCode: string, body: RideDebtLimitValues): Observable<RideDebtLimits>;
  abstract removeZoneLimit(zoneCode: string): Observable<void>;

  abstract feeRules(zone?: string | null, category?: string | null): Observable<RideTripFeeRule[]>;
  abstract createFeeRule(body: RideTripFeeRuleBody): Observable<RideTripFeeRule | null>;
  /**
   * Zone and category names for the fee rules page. Best effort: those lists need RideZones.View;
   * without it they come back empty and the page shows the codes.
   */
  abstract options(): Observable<RideMoneyOptions>;
}

const seg = (v: string) => encodeURIComponent(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function debtWrite(raw: unknown): RideRiderDebtWrite {
  const r = isObj(raw) ? raw : {};
  // The relay may answer with the debt itself, or wrap it ({ debt, riderName?, alreadyRecorded });
  // toRiderDebt reads both (BUG-5056).
  const debt = toRiderDebt(r);
  return { debt, alreadyRecorded: r['alreadyRecorded'] === true };
}

@Injectable()
export class RideMoneyHttpService extends RideMoneyApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride`;

  drivers(filter: RideLedgerFilter, page: number, pageSize: number): Observable<RideMoneyPage<RideLedgerDriver>> {
    let params = new HttpParams().set('page', String(page)).set('pageSize', String(pageSize));
    if (filter) params = params.set('filter', filter);
    return this.http.get<unknown>(`${this.base}/driver-ledger/drivers`, { params }).pipe(map(toLedgerDrivers));
  }

  ledger(driverId: string, page: number, pageSize: number): Observable<RideDriverLedger> {
    const params = new HttpParams().set('page', String(page)).set('pageSize', String(pageSize));
    return this.http.get<unknown>(`${this.base}/drivers/${seg(driverId)}/ledger`, { params }).pipe(map(toDriverLedger));
  }

  addPayment(driverId: string, body: RideLedgerPaymentBody): Observable<RideDriverLedger> {
    return this.http.post<unknown>(`${this.base}/drivers/${seg(driverId)}/ledger/payments`, body).pipe(map(toDriverLedger));
  }

  addAdjustment(driverId: string, body: RideLedgerAdjustmentBody): Observable<RideDriverLedger> {
    return this.http.post<unknown>(`${this.base}/drivers/${seg(driverId)}/ledger/adjustments`, body).pipe(map(toDriverLedger));
  }

  riderDebts(status: RideRiderDebtFilter, page: number, pageSize: number): Observable<RideRiderDebtList> {
    const params = new HttpParams().set('status', status).set('page', String(page)).set('pageSize', String(pageSize));
    return this.http.get<unknown>(`${this.base}/rider-debts`, { params }).pipe(map(toRiderDebtList));
  }

  riderDebt(debtId: string): Observable<RideRiderDebt | null> {
    return this.http.get<unknown>(`${this.base}/rider-debts/${seg(debtId)}`).pipe(map(toRiderDebt));
  }

  payRiderDebt(debtId: string, body: RideRiderDebtPaymentBody): Observable<RideRiderDebtWrite> {
    return this.http.post<unknown>(`${this.base}/rider-debts/${seg(debtId)}/payments`, body).pipe(map(debtWrite));
  }

  decideRiderDebt(debtId: string, body: RideRiderDebtDecideBody): Observable<RideRiderDebtWrite> {
    return this.http.post<unknown>(`${this.base}/rider-debts/${seg(debtId)}/decide`, body).pipe(map(debtWrite));
  }

  limits(): Observable<RideDebtLimits> {
    return this.http.get<unknown>(`${this.base}/debt-limits`).pipe(map(toDebtLimits));
  }

  savePlatformLimit(body: RideDebtLimitValues): Observable<RideDebtLimits> {
    return this.http.put<unknown>(`${this.base}/debt-limits/platform`, body).pipe(map(toDebtLimits));
  }

  saveZoneLimit(zoneCode: string, body: RideDebtLimitValues): Observable<RideDebtLimits> {
    return this.http.put<unknown>(`${this.base}/debt-limits/zones/${seg(zoneCode)}`, body).pipe(map(toDebtLimits));
  }

  removeZoneLimit(zoneCode: string): Observable<void> {
    return this.http.delete<unknown>(`${this.base}/debt-limits/zones/${seg(zoneCode)}`).pipe(map(() => undefined));
  }

  feeRules(zone?: string | null, category?: string | null): Observable<RideTripFeeRule[]> {
    let params = new HttpParams();
    if (zone) params = params.set('zone', zone);
    if (category) params = params.set('category', category);
    return this.http.get<unknown>(`${this.base}/trip-fee-rules`, { params }).pipe(map(toTripFeeRules));
  }

  createFeeRule(body: RideTripFeeRuleBody): Observable<RideTripFeeRule | null> {
    return this.http.post<unknown>(`${this.base}/trip-fee-rules`, body).pipe(map(toTripFeeRule));
  }

  options(): Observable<RideMoneyOptions> {
    return forkJoin({
      zones: this.http.get<unknown>(`${this.base}/zones`).pipe(map((raw) => toOptions(raw, 'code')), catchError(() => of([]))),
      categories: this.http.get<unknown>(`${this.base}/vehicle-categories`).pipe(map((raw) => toOptions(raw, 'key')), catchError(() => of([]))),
    });
  }
}
