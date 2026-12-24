import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Observable, from, throwError } from 'rxjs';
import { catchError, map, mergeMap } from 'rxjs/operators';
import { environment } from 'src/environments/environment';
import {
  ImportPreview, ImportReport, ImportRowsPage, MigrationFilter, MigrationPage, MigrationRequest, RowsQuery, SheetChange,
  migrationStatusQuery, normalizeMigrationPage, normalizePreview, normalizeReport, normalizeRequest, normalizeRows, unwrapData,
} from '../pages-d3/data-integration/data-integration.model';

export interface MigrationListQuery {
  filter: MigrationFilter;
  accountId?: string | null;
  pageNumber: number;
  pageSize: number;
}

export interface MigrationFile {
  blob: Blob;
  fileName: string;
}

/**
 * «طلبات نقل البيانات» (TAS-3900), through lfeenAdminAPI's relay of Core's api/admin/data-migration-requests
 * (TAS-3894). The relay adds X-Admin-Name, so every step is written with the member's name. DataMigrations.View
 * reads, DataMigrations.Manage writes. There is no route to run an import or give the guests' consent.
 * Writes are never retried automatically.
 */
@Injectable({ providedIn: 'root' })
export class DataMigrationRequestsService {
  private http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/admin/data-migration-requests`;

  private one(id: string): string {
    return `${this.url}/${encodeURIComponent(id)}`;
  }

  /** Open requests come oldest first; any other filter newest first. */
  list(query: MigrationListQuery): Observable<MigrationPage> {
    let params = new HttpParams()
      .set('status', migrationStatusQuery(query.filter))
      .set('pageNumber', query.pageNumber)
      .set('pageSize', query.pageSize);
    if (query.accountId) params = params.set('accountId', query.accountId);
    return this.http.get(this.url, { params }).pipe(map(res => normalizeMigrationPage(res, query.pageSize)));
  }

  /** The request with events[] (every step: when, who, what). */
  get(id: string): Observable<MigrationRequest> {
    return this.http.get(this.one(id)).pipe(map(res => normalizeRequest(unwrapData(res))));
  }

  /** The host's file. The download itself is written on the request. */
  file(id: string): Observable<MigrationFile> {
    return this.http.get(`${this.one(id)}/file`, { observe: 'response', responseType: 'blob' }).pipe(
      map(res => ({ blob: res.body ?? new Blob([]), fileName: fileNameOf(res.headers.get('Content-Disposition')) })),
      // With responseType 'blob' a JSON refusal arrives as a Blob: read it so the page sees its errorCode.
      catchError((err: HttpErrorResponse) =>
        from(readBlobError(err?.error)).pipe(
          mergeMap(body => throwError(() => new HttpErrorResponse({
            status: err?.status ?? 0, statusText: err?.statusText, url: err?.url ?? undefined, headers: err?.headers, error: body,
          }))),
        ),
      ),
    );
  }

  take(id: string): Observable<MigrationRequest> {
    return this.http.post(`${this.one(id)}/take`, {}).pipe(map(res => normalizeRequest(unwrapData(res))));
  }

  /** Makes the import from the kept file in the host's name; the same import again while it is open. */
  prepareImport(id: string): Observable<ImportReport> {
    return this.http.post(`${this.one(id)}/import`, {}).pipe(map(normalizeReport));
  }

  report(id: string): Observable<ImportReport> {
    return this.http.get(`${this.one(id)}/import`).pipe(map(normalizeReport));
  }

  rows(id: string, sheetId: string, query: RowsQuery): Observable<ImportRowsPage> {
    let params = new HttpParams();
    if (query.filter) params = params.set('filter', query.filter);
    if (query.code) params = params.set('code', query.code);
    if (query.fieldKey) params = params.set('fieldKey', query.fieldKey);
    if (query.pageNumber) params = params.set('pageNumber', query.pageNumber);
    if (query.pageSize) params = params.set('pageSize', query.pageSize);
    return this.http
      .get(`${this.one(id)}/import/sheets/${encodeURIComponent(sheetId)}/rows`, { params })
      .pipe(map(normalizeRows));
  }

  /** Read only; an old `version` answers 409 STALE_STATE. */
  preview(id: string, version: string | null): Observable<ImportPreview> {
    let params = new HttpParams();
    if (version) params = params.set('version', version);
    return this.http.get(`${this.one(id)}/import/preview`, { params }).pipe(map(normalizePreview));
  }

  /** Only what changed is sent; the reply is the whole report with a new version. */
  updateSheet(id: string, sheetId: string, change: SheetChange, version: string | null): Observable<ImportReport> {
    return this.http
      .put(`${this.one(id)}/import/sheets/${encodeURIComponent(sheetId)}`, { ...change, version })
      .pipe(map(normalizeReport));
  }

  /** optionId: an option id, '' = leave these cells empty, null = back to automatic matching. */
  setValueChoice(id: string, fieldKey: string, fileValue: string, optionId: string | null, version: string | null): Observable<ImportReport> {
    return this.http
      .put(`${this.one(id)}/import/value-choices`, { fieldKey, fileValue, optionId, version })
      .pipe(map(normalizeReport));
  }

  /** A cell (value null = back to the file's value) and/or excluding the row. */
  editRow(
    id: string, sheetId: string, rowNumber: number,
    edit: { fieldKey?: string; value?: string | null; exclude?: boolean }, version: string | null,
  ): Observable<ImportReport> {
    return this.http
      .patch(`${this.one(id)}/import/sheets/${encodeURIComponent(sheetId)}/rows/${rowNumber}`, { ...edit, version })
      .pipe(map(normalizeReport));
  }

  /** The import is prepared: the host is notified to review it and run it with his PIN. */
  ready(id: string, note: string | null): Observable<MigrationRequest> {
    return this.http.post(`${this.one(id)}/ready`, { note }).pipe(map(res => normalizeRequest(unwrapData(res))));
  }

  /** Closes the request; the reason reaches the host (the file is deleted, an unrun import cancelled). */
  cancel(id: string, note: string): Observable<MigrationRequest> {
    return this.http.post(`${this.one(id)}/cancel`, { note }).pipe(map(res => normalizeRequest(unwrapData(res))));
  }
}

export function fileNameOf(disposition: string | null): string {
  if (disposition) {
    const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition);
    if (star) {
      try {
        return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
      } catch {
        /* fall through to the plain name */
      }
    }
    const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
    if (plain) return plain[1].trim();
  }
  return 'file';
}

async function readBlobError(error: unknown): Promise<unknown> {
  if (!(error instanceof Blob)) return error;
  try {
    const text = await error.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
