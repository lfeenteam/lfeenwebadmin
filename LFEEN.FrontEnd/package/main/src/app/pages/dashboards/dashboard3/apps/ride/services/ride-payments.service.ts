import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RidePayment, RidePaymentList, RidePaymentQuery, RidePaymentReconciliation } from '../interfaces/ride-payments.model';
import { toPaymentList, toReconciliation, toRidePayment } from '../utils/ride-payments-normalize';

/**
 * TAS-3725: Ride's electronic payment links (A-025 list, A-026 details, A-035 daily reconciliation) through the
 * admin API relay (api/admin/ride/payments…, RideFinance.View). Read only: nothing here changes a payment.
 */
export abstract class RidePaymentsApi {
  abstract list(query: RidePaymentQuery): Observable<RidePaymentList>;
  /** null when the answer has no payment in it (the page shows "not found"). */
  abstract get(paymentId: string): Observable<RidePayment | null>;
  /** from / to: Riyadh days (yyyy-MM-dd); both null = the API's default (the last 30 days). */
  abstract reconciliation(from: string | null, to: string | null): Observable<RidePaymentReconciliation>;
}

@Injectable()
export class RidePaymentsHttpService extends RidePaymentsApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/payments`;

  list(q: RidePaymentQuery): Observable<RidePaymentList> {
    let params = new HttpParams().set('page', String(q.page)).set('pageSize', String(q.pageSize));
    // "all" is the API's default: left out.
    if (q.status !== 'all') params = params.set('status', q.status);
    if (q.purpose !== 'all') params = params.set('purpose', q.purpose);
    if (q.from) params = params.set('from', q.from);
    if (q.to) params = params.set('to', q.to);
    const search = q.search.trim();
    if (search) params = params.set('search', search);
    return this.http.get<unknown>(this.base, { params }).pipe(map(toPaymentList));
  }

  get(paymentId: string): Observable<RidePayment | null> {
    return this.http.get<unknown>(`${this.base}/${encodeURIComponent(paymentId)}`).pipe(map(toRidePayment));
  }

  reconciliation(from: string | null, to: string | null): Observable<RidePaymentReconciliation> {
    let params = new HttpParams();
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get<unknown>(`${this.base}/reconciliation`, { params }).pipe(map(toReconciliation));
  }
}
