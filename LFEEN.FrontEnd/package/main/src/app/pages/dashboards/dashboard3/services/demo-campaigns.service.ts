import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  DemoCampaign,
  DemoCampaignResultRow,
  DemoCampaignResults,
  DemoCampaignResultsQuery,
  DemoCampaignsQuery,
  SaveDemoCampaignRequest
} from '../interfaces/demo-lead.model';
import { demoQueryParams, unwrapDemo } from './demo-leads.service';

/**
 * BUG-5324: each results row carries its numbers inside `stats`, while `total` comes flat.
 * Lifts `stats` up to the row so both read the same way; a row that is already flat stays as it is.
 * A number missing from `stats` falls back to the row's own field.
 */
export function flattenResultRow(row: any): DemoCampaignResultRow | null {
  if (!row || typeof row !== 'object') return null;
  const stats = row.stats && typeof row.stats === 'object' ? row.stats : null;
  if (!stats) return row;
  const { stats: _stats, ...rest } = row;
  const lifted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(stats)) {
    if (value !== null && value !== undefined) lifted[key] = value;
    else if (!(key in rest)) lifted[key] = value;
  }
  return { ...rest, ...lifted };
}

/** The list may come as a plain array or as a page ({ items }). */
export function campaignItems(res: any): DemoCampaign[] {
  const body = unwrapDemo<any>(res);
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.items)) return body.items;
  return [];
}

// TAS-4104: ad campaigns for the demo page (api/admin/demo-campaigns). Stopping a campaign
// erases nothing: requests from its old ads stay with it.
@Injectable({ providedIn: 'root' })
export class DemoCampaignsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/api/admin/demo-campaigns`;

  list(query: DemoCampaignsQuery = {}): Observable<DemoCampaign[]> {
    return this.http.get(this.baseUrl, { params: demoQueryParams(query) }).pipe(map(campaignItems));
  }

  get(id: string): Observable<DemoCampaign> {
    return this.http.get(`${this.baseUrl}/${encodeURIComponent(id)}`).pipe(map(r => unwrapDemo<DemoCampaign>(r)));
  }

  /** 201 with the campaign and its link. */
  create(body: SaveDemoCampaignRequest): Observable<DemoCampaign> {
    return this.http.post(this.baseUrl, body).pipe(map(r => unwrapDemo<DemoCampaign>(r)));
  }

  /** A field left out stays as it is; "" clears a text; clearBudget / clearDates remove those. */
  update(id: string, body: SaveDemoCampaignRequest): Observable<DemoCampaign> {
    return this.http.put(`${this.baseUrl}/${encodeURIComponent(id)}`, body).pipe(map(r => unwrapDemo<DemoCampaign>(r)));
  }

  stop(id: string): Observable<DemoCampaign> {
    return this.http.post(`${this.baseUrl}/${encodeURIComponent(id)}/stop`, {}).pipe(map(r => unwrapDemo<DemoCampaign>(r)));
  }

  start(id: string): Observable<DemoCampaign> {
    return this.http.post(`${this.baseUrl}/${encodeURIComponent(id)}/start`, {}).pipe(map(r => unwrapDemo<DemoCampaign>(r)));
  }

  results(query: DemoCampaignResultsQuery): Observable<DemoCampaignResults> {
    return this.http.get(`${this.baseUrl}/results`, { params: demoQueryParams(query) }).pipe(
      map(r => {
        const body = unwrapDemo<any>(r) ?? {};
        const rows = Array.isArray(body.rows)
          ? body.rows.map(flattenResultRow).filter((r: DemoCampaignResultRow | null): r is DemoCampaignResultRow => !!r)
          : [];
        return { rows, total: flattenResultRow(body.total) };
      }),
    );
  }
}
