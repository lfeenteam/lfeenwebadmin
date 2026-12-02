import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import { SearchDemandReport } from '../pages-d3/search-demand/search-demand.model';

export interface SearchDemandQuery {
  /** yyyy-MM-dd, Saudi time. Without from/to the API reports the last 30 days. */
  from?: string | null;
  to?: string | null;
  /** One city; 0 = searches outside every Lfeen city. */
  cityId?: number | null;
}

@Injectable({ providedIn: 'root' })
export class SearchDemandService {
  private http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/admin/search-demand`;

  /** Needs SearchDemand.View. A bad period answers 400 SEARCH_DEMAND_PERIOD_INVALID. */
  getReport(query: SearchDemandQuery = {}): Observable<SearchDemandReport> {
    let params = new HttpParams();
    if (query.from) params = params.set('from', query.from);
    if (query.to) params = params.set('to', query.to);
    if (query.cityId !== null && query.cityId !== undefined) params = params.set('cityId', String(query.cityId));
    return this.http.get<SearchDemandReport>(this.url, { params });
  }
}
