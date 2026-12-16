import { TranslateService } from '@ngx-translate/core';
import { Observable, debounceTime, distinctUntilChanged, map, skip, startWith } from 'rxjs';

/**
 * Emits the new language once per real language switch, for pages whose text comes back
 * localized by the API (Accept-Language) and must be fetched again (BUG-4155).
 *
 * - One tick late: the header calls `translate.use()` before it updates CoreService, which
 *   AuthInterceptor reads for Accept-Language. With the language file already cached,
 *   `onLangChange` fires synchronously — a request made right then would still say the old one.
 * - Once: a single switch can emit `onLangChange` more than once (header + languageSyncGuard,
 *   BUG-4154), and nothing is emitted for the language the page already loaded in.
 *
 * @param loadedLang the language the page's data was first requested in.
 */
export function languageSwitches(translate: TranslateService, loadedLang: string): Observable<string> {
  return translate.onLangChange.pipe(
    map(e => e.lang),
    debounceTime(0),
    startWith(loadedLang),
    distinctUntilChanged(),
    skip(1),
  );
}
