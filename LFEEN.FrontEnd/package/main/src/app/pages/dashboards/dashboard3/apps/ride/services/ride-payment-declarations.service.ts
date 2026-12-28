import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideDeclarationPage, RideDeclarationQuery } from '../interfaces/ride-payment-declarations.model';
import { toDeclarationPage } from '../utils/ride-payment-declarations-normalize';

/** TAS-3739: what the «إقرارات الدفع» page needs (read-only). */
export abstract class RidePaymentDeclarationsApi {
  abstract list(query: RideDeclarationQuery): Observable<RideDeclarationPage>;
}

/** The admin API relay: GET api/admin/ride/payment-declarations (RideSupport.View). */
@Injectable()
export class RidePaymentDeclarationsHttpService extends RidePaymentDeclarationsApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/payment-declarations`;

  list(q: RideDeclarationQuery): Observable<RideDeclarationPage> {
    let params = new HttpParams().set('pageNumber', String(q.pageNumber)).set('pageSize', String(q.pageSize));
    if (q.from) params = params.set('from', q.from);
    if (q.to) params = params.set('to', q.to);
    if (q.driverId) params = params.set('driverId', q.driverId);
    // TAS-4031: sent only when chosen; the page offers it only once the answer carries `counts`.
    if (q.outcome) params = params.set('outcome', q.outcome);
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toDeclarationPage(raw, q)));
  }
}
