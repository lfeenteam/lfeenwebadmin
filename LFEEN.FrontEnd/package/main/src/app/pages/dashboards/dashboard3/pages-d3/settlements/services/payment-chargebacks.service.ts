import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  CreatePaymentChargebackRequest,
  PaymentChargeback,
  PaymentChargebackPage,
  PaymentChargebackQuery,
  ResolvePaymentChargebackRequest
} from '../interfaces/payment-chargeback.model';

/** Bank chargebacks (BUG-1485) — relayed by lfeenAdminAPI to the core's api/admin/payment-chargebacks. */
@Injectable({ providedIn: 'root' })
export class PaymentChargebacksService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/payment-chargebacks`;

  /** Newest first. openCount / openAmount cover every open chargeback, whatever the filter. */
  list(query: PaymentChargebackQuery): Observable<PaymentChargebackPage> {
    let params = new HttpParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    });
    return this.http.get<PaymentChargebackPage>(this.url, { params });
  }

  get(id: string): Observable<PaymentChargeback> {
    return this.http.get<PaymentChargeback>(`${this.url}/${id}`);
  }

  /** Not retried by the server — a second click with the same reference answers CHARGEBACK_DUPLICATE. */
  create(body: CreatePaymentChargebackRequest): Observable<PaymentChargeback> {
    return this.http.post<PaymentChargeback>(this.url, body);
  }

  /** Open chargebacks only. Lost is final. */
  resolve(id: string, body: ResolvePaymentChargebackRequest): Observable<PaymentChargeback> {
    return this.http.post<PaymentChargeback>(`${this.url}/${id}/resolve`, body);
  }
}
