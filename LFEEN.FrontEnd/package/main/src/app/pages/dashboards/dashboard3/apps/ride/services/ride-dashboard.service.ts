import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../../../../environments/environment';
import { RideDashboard, RideDashboardPeriod } from '../interfaces/ride-dashboard.model';

/** Lfeen Ride's dashboard, relayed by the admin API from the Ride service. */
@Injectable({ providedIn: 'root' })
export class RideDashboardService {
  private http = inject(HttpClient);
  private baseUrl = `${environment.apiBaseUrl}/api/admin/ride/dashboard`;

  get(period: RideDashboardPeriod): Observable<RideDashboard> {
    return this.http.get<RideDashboard>(this.baseUrl, { params: new HttpParams().set('period', period) });
  }
}
