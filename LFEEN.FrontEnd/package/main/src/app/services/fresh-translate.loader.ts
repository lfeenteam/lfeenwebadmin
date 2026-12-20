import { HttpClient, HttpHeaders } from '@angular/common/http';
import { TranslateLoader } from '@ngx-translate/core';
import { Observable } from 'rxjs';

/**
 * Loads ./assets/i18n/<lang>.json, always checking with the server first. The host caches these
 * files for 10 minutes (Cache-Control: max-age=600) and their names never change, so right after a
 * deploy a reload got the new main bundle with the old translation file and new keys showed raw
 * ("d3.forecast.noHistoryNote") for the whole session (BUG-4020, same as BUG-3644 in the client
 * web). With no-cache the browser revalidates by ETag: an unchanged file costs a 304, a changed one
 * is downloaded at once.
 */
export class FreshTranslateLoader implements TranslateLoader {
  static readonly HEADERS = new HttpHeaders({ 'Cache-Control': 'no-cache', Pragma: 'no-cache' });

  constructor(private http: HttpClient) {}

  getTranslation(lang: string): Observable<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>(`./assets/i18n/${lang}.json`, {
      headers: FreshTranslateLoader.HEADERS,
    });
  }
}

export function HttpLoaderFactory(http: HttpClient): TranslateLoader {
  return new FreshTranslateLoader(http);
}
