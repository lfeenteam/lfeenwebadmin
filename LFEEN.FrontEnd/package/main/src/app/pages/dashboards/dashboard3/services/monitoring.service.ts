import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  MonitoringOverview, MonitoringRouteDetail, MonitoringRouteKey, MonitoringRoutesResponse,
  MonitoringSlowRequestsPage, MonitoringSort,
} from '../pages-d3/monitoring/monitoring.model';

export interface MonitoringRoutesQuery {
  hours: number;
  /** Empty / null = every app. */
  area?: string | null;
  sort?: MonitoringSort;
  search?: string | null;
  limit?: number;
}

export interface MonitoringSlowRequestsQuery {
  hours: number;
  area?: string | null;
  /** Part of a route, or a whole traceId. */
  search?: string | null;
  pageNumber?: number;
  pageSize?: number;
}

/**
 * Performance monitoring (TAS-2941). Every call needs Monitoring.View; with the backend's
 * Monitoring:Enabled flag off, all of them but status answer 404 MONITORING_DISABLED,
 * and a bad area / sort / search answers 400 MONITORING_FILTER_INVALID.
 */
@Injectable({ providedIn: 'root' })
export class MonitoringService {
  private http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/admin/monitoring`;

  /** Never 404 — ask it before anything else. */
  status(): Observable<{ enabled: boolean }> {
    return this.http.get<{ enabled: boolean }>(`${this.url}/status`);
  }

  overview(hours: number): Observable<MonitoringOverview> {
    return this.http.get<MonitoringOverview>(`${this.url}/overview`, { params: new HttpParams().set('hours', hours) });
  }

  routes(query: MonitoringRoutesQuery): Observable<MonitoringRoutesResponse> {
    let params = new HttpParams().set('hours', query.hours);
    if (query.area) params = params.set('area', query.area);
    if (query.sort) params = params.set('sort', query.sort);
    const search = query.search?.trim();
    if (search) params = params.set('search', search);
    if (query.limit) params = params.set('limit', query.limit);
    return this.http.get<MonitoringRoutesResponse>(`${this.url}/routes`, { params });
  }

  /** One API. The route has slashes in it — HttpParams encodes it. */
  routeDetail(key: MonitoringRouteKey, hours: number): Observable<MonitoringRouteDetail> {
    const params = new HttpParams()
      .set('area', key.area)
      .set('method', key.method)
      .set('route', key.route)
      .set('hours', hours);
    return this.http.get<MonitoringRouteDetail>(`${this.url}/routes/detail`, { params });
  }

  /** Requests slower than 2 seconds, newest first. */
  slowRequests(query: MonitoringSlowRequestsQuery): Observable<MonitoringSlowRequestsPage> {
    let params = new HttpParams().set('hours', query.hours);
    if (query.area) params = params.set('area', query.area);
    const search = query.search?.trim();
    if (search) params = params.set('search', search);
    params = params.set('pageNumber', query.pageNumber ?? 1);
    params = params.set('pageSize', query.pageSize ?? 20);
    return this.http.get<MonitoringSlowRequestsPage>(`${this.url}/slow-requests`, { params });
  }
}
