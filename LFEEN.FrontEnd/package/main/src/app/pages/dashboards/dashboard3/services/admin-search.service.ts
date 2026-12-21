import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ADMIN_SEARCH_RECENT_KEY, AdminSearchResult, AdminSearchType } from '../interfaces/admin-search.model';
import { LoginService } from './login/login.service';
import { ActivePlatform } from './platform.service';

/** Results per type in the panel; "view all" asks for up to EXPANDED_TAKE of one type. */
export const SEARCH_TAKE = 5;
export const EXPANDED_TAKE = 50;

const RECENT_KEY = ADMIN_SEARCH_RECENT_KEY;
const MAX_RECENT = 5;

@Injectable({ providedIn: 'root' })
export class AdminSearchService {
  private http = inject(HttpClient);
  private platform = inject(ActivePlatform);
  private readonly url = `${environment.apiBaseUrl}/api/admin/search`;

  constructor() {
    // This service is app-wide: without this, the next admin to sign in on the same tab
    // would see the previous admin's recent searches and last query (phones, names) — BUG-3735.
    inject(LoginService).loggingOut$.subscribe(() => {
      this.clearRecent();
      this.lastQuery.set('');
    });
  }

  /** The last query typed, so reopening the panel (Ctrl+K) shows it again. */
  readonly lastQuery = signal('');

  /**
   * Queries that led to an opened result. Kept in sessionStorage only (they may hold a
   * phone or a name), so they end with the tab.
   */
  readonly recent = signal<string[]>(readRecent());

  /**
   * One request for every type the admin may see. `types` narrows it (used by "view all");
   * a server that ignores it still answers with that type among the others.
   */
  search(q: string, take = SEARCH_TAKE, types?: AdminSearchType[]): Observable<AdminSearchResult> {
    let params = new HttpParams().set('q', q).set('take', String(take));
    if (types?.length) params = params.set('types', types.join(','));
    // TAS-3677: inside Lfeen Ride the search covers Ride's trips and captains (+ employees).
    // Lfeen sends nothing, so its request stays exactly as before.
    if (this.platform.key() === 'ride') params = params.set('platform', 'ride');
    return this.http.get<unknown>(this.url, { params }).pipe(map(unwrap));
  }

  remember(q: string): void {
    const query = q.trim();
    if (!query) return;
    const next = [query, ...this.recent().filter(r => r !== query)].slice(0, MAX_RECENT);
    this.recent.set(next);
    writeRecent(next);
  }

  clearRecent(): void {
    this.recent.set([]);
    writeRecent([]);
  }
}

function unwrap(res: unknown): AdminSearchResult {
  if (res && typeof res === 'object' && 'data' in res) {
    return ((res as { data: AdminSearchResult | null }).data ?? {}) as AdminSearchResult;
  }
  return (res ?? {}) as AdminSearchResult;
}

function readRecent(): string[] {
  try {
    const list = JSON.parse(sessionStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function writeRecent(list: string[]): void {
  try {
    if (list.length) sessionStorage.setItem(RECENT_KEY, JSON.stringify(list));
    else sessionStorage.removeItem(RECENT_KEY);
  } catch {
    /* storage blocked — the list just isn't kept */
  }
}
