import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  FEATURE_SWITCH_HISTORY_LIMIT, FeatureSwitch, FeatureSwitchDetail, FeatureSwitchHistoryEntry, FeatureSwitchUpdate,
  normalizeFeature, sortFeatures, unwrapData, unwrapList,
} from '../pages-d3/feature-switches/feature-switches.model';

/**
 * Feature switches (TAS-2929), through lfeenAdminAPI. Reading needs FeatureSwitches.View,
 * switching needs FeatureSwitches.Manage. A change reaches every server within ~30 seconds.
 * Writes are never retried automatically.
 */
@Injectable({ providedIn: 'root' })
export class FeatureSwitchesService {
  private http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/admin/feature-switches`;

  list(): Observable<FeatureSwitch[]> {
    return this.http.get(this.url).pipe(
      map(res => sortFeatures(unwrapList<FeatureSwitch>(res).filter(f => !!f?.key).map(normalizeFeature))),
    );
  }

  /** The item plus `impact`: what is running on the feature now (for the switch-off confirmation). */
  get(key: string): Observable<FeatureSwitchDetail> {
    return this.http.get(`${this.url}/${encodeURIComponent(key)}`).pipe(
      map(res => {
        const detail = normalizeFeature(unwrapData<FeatureSwitchDetail>(res));
        return { ...detail, impact: Array.isArray(detail.impact) ? detail.impact : [] };
      }),
    );
  }

  /** Switch off: `{ enabled: false, confirm: true, note }`. Switch on: `{ enabled: true }`. */
  set(key: string, body: FeatureSwitchUpdate): Observable<unknown> {
    return this.http.put(`${this.url}/${encodeURIComponent(key)}`, body);
  }

  /** Newest first. */
  history(key: string, limit = FEATURE_SWITCH_HISTORY_LIMIT): Observable<FeatureSwitchHistoryEntry[]> {
    const params = new HttpParams().set('limit', limit);
    return this.http.get(`${this.url}/${encodeURIComponent(key)}/history`, { params }).pipe(
      map(res => unwrapList<FeatureSwitchHistoryEntry>(res)),
    );
  }
}
