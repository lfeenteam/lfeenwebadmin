import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { finalize } from 'rxjs';

/**
 * Applies a language to ngx-translate once (BUG-4154).
 *
 * ngx-translate v14 only updates `currentLang` after the language's file has loaded, and every
 * `use()` made meanwhile emits its own `onLangChange` when the file arrives. A single switch calls
 * `use()` from languageSyncGuard on every route level plus the header, so the first switch to a
 * language not loaded yet reloaded pages that listen to `onLangChange` several times.
 * Here a `use()` already on its way for the same language isn't repeated.
 */
@Injectable({ providedIn: 'root' })
export class TranslateLanguageService {
  private readonly translate = inject(TranslateService);
  /** The language whose file is still loading, if any. */
  private pendingLang: string | null = null;

  use(lang: string): void {
    if (this.translate.currentLang === lang || this.pendingLang === lang) return;

    this.pendingLang = lang;
    this.translate
      .use(lang)
      // Cleared on error too, so a failed load doesn't block switching to that language later.
      .pipe(finalize(() => { if (this.pendingLang === lang) this.pendingLang = null; }))
      .subscribe({ error: () => {} });
  }
}
