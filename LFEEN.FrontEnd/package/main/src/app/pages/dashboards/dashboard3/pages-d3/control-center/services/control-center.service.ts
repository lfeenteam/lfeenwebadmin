import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  ControlCenterApp, ControlCenterPlatform, ControlCenterSummary, ReleaseConfig, SaveMaintenanceRequest,
  SaveReleaseRequest, SaveThemeRequest, SeasonalTheme, VersionImpact,
} from '../interfaces/control-center.model';
import {
  HealthApp, HealthPlatform, HealthRange, JsonObject, OpsAlert, OpsAlertFilter, normalizeOpsAlert, unwrapList,
} from '../interfaces/ops-alerts.model';

/**
 * LFEENAdmin.API app-runtime endpoints. The backend talks to the main API, does partial
 * updates, Saudi-day ↔ UTC conversion and audit logging. Auth + Accept-Language come
 * from AuthInterceptor. Every success is 200 with the payload itself (no envelope).
 */
@Injectable({ providedIn: 'root' })
export class ControlCenterService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiBaseUrl}/api/app-runtime`;

  getSummary(): Observable<ControlCenterSummary> {
    return this.http.get<ControlCenterSummary>(`${this.apiUrl}/summary`);
  }

  // ── Themes ──────────────────────────────────────────────────

  /** Without `app` the list covers every app; inactive ones included, expired ones not. */
  getThemes(): Observable<SeasonalTheme[]> {
    const params = new HttpParams().set('includeInactive', true).set('includeExpired', false);
    return this.http.get<SeasonalTheme[]>(`${this.apiUrl}/themes`, { params });
  }

  getTheme(id: string): Observable<SeasonalTheme> {
    return this.http.get<SeasonalTheme>(`${this.apiUrl}/themes/${encodeURIComponent(id)}`);
  }

  createTheme(body: SaveThemeRequest): Observable<SeasonalTheme> {
    return this.http.post<SeasonalTheme>(`${this.apiUrl}/themes`, body);
  }

  updateTheme(id: string, body: SaveThemeRequest): Observable<SeasonalTheme> {
    return this.http.put<SeasonalTheme>(`${this.apiUrl}/themes/${encodeURIComponent(id)}`, body);
  }

  setThemeActive(id: string, isActive: boolean): Observable<SeasonalTheme> {
    return this.http.patch<SeasonalTheme>(`${this.apiUrl}/themes/${encodeURIComponent(id)}/active`, { isActive });
  }

  /** Soft delete — the key becomes free again. */
  deleteTheme(id: string): Observable<boolean> {
    return this.http.delete<boolean>(`${this.apiUrl}/themes/${encodeURIComponent(id)}`);
  }

  approveTheme(id: string): Observable<SeasonalTheme> {
    return this.http.post<SeasonalTheme>(`${this.apiUrl}/themes/${encodeURIComponent(id)}/approve`, null);
  }

  /** days ∈ [-30, 30] and ≠ 0; negative moves the theme earlier. */
  shiftTheme(id: string, days: number): Observable<SeasonalTheme> {
    return this.http.post<SeasonalTheme>(`${this.apiUrl}/themes/${encodeURIComponent(id)}/shift`, { days });
  }

  // ── Releases & maintenance ──────────────────────────────────

  /** One entry per platform (Web included — callers ignore it). Feeds both tabs. */
  getReleases(app: ControlCenterApp): Observable<ReleaseConfig[]> {
    return this.http.get<ReleaseConfig[]>(`${this.apiUrl}/releases`, { params: { app } });
  }

  getVersionImpact(app: ControlCenterApp, platform: ControlCenterPlatform, minVersion: string): Observable<VersionImpact> {
    return this.http.get<VersionImpact>(`${this.apiUrl}/releases/${app}/${platform}/impact`, { params: { minVersion } });
  }

  saveRelease(app: ControlCenterApp, platform: ControlCenterPlatform, body: SaveReleaseRequest): Observable<ReleaseConfig> {
    return this.http.put<ReleaseConfig>(`${this.apiUrl}/releases/${app}/${platform}`, body);
  }

  /** Returns one entry per platform it changed. */
  saveMaintenance(app: ControlCenterApp, body: SaveMaintenanceRequest): Observable<ReleaseConfig[]> {
    return this.http.put<ReleaseConfig[]>(`${this.apiUrl}/maintenance/${app}`, body);
  }

  // ── Ops alerts & app health (AppRuntime.View; writes need AppRuntime.ManageAlerts) ──

  /** Newest first, in the API's own order. Empty filters are left out of the query. */
  getAlerts(filter: OpsAlertFilter): Observable<OpsAlert[]> {
    let params = new HttpParams().set('take', filter.take);
    if (filter.status) params = params.set('status', filter.status);
    if (filter.minSeverity) params = params.set('minSeverity', filter.minSeverity);
    if (filter.eventType.trim()) params = params.set('eventType', filter.eventType.trim());
    if (filter.project.trim()) params = params.set('project', filter.project.trim());
    return this.http.get<unknown>(`${this.apiUrl}/alerts`, { params }).pipe(
      map(body => unwrapList(body).map(normalizeOpsAlert)),
    );
  }

  /** Checks the delivery channel is reachable. */
  pingAlerts(): Observable<unknown> {
    return this.http.get<unknown>(`${this.apiUrl}/alerts/ping`);
  }

  sendTestAlert(): Observable<unknown> {
    return this.http.post<unknown>(`${this.apiUrl}/alerts/test`, null);
  }

  getHealth(app: HealthApp, platform: HealthPlatform, range: HealthRange): Observable<JsonObject> {
    let params = new HttpParams().set('app', app).set('range', range);
    if (platform) params = params.set('platform', platform);
    return this.http.get<JsonObject>(`${this.apiUrl}/insights/health`, { params });
  }

  getHealthSettings(): Observable<JsonObject> {
    return this.http.get<JsonObject>(`${this.apiUrl}/insights/health/settings`);
  }

  /** Sends the whole settings object back (unknown fields round-trip unchanged). */
  saveHealthSettings(body: JsonObject): Observable<JsonObject> {
    return this.http.put<JsonObject>(`${this.apiUrl}/insights/health/settings`, body);
  }

  getVersions(app: HealthApp, platform: HealthPlatform, days = 14): Observable<JsonObject> {
    let params = new HttpParams().set('app', app).set('days', days);
    if (platform) params = params.set('platform', platform);
    return this.http.get<JsonObject>(`${this.apiUrl}/insights/versions`, { params });
  }
}
