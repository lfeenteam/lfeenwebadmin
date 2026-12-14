import { Component, OnInit, computed, effect, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { BidiModule } from '@angular/cdk/bidi';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CoreService } from './services/core.service';
import { TranslateService } from '@ngx-translate/core';
import { LoginService } from './pages/dashboards/dashboard3/services/login/login.service';
import { safeReturnUrl } from './guards/return-url.util';
import { SessionEndReason } from './guards/session-end.util';
import { ChunkLoadRecoveryService } from './guards/chunk-load-recovery.service';
import { PageLoadFailedComponent } from './components/page-load-failed/page-load-failed.component';

function langFromUrl(): 'ar' | 'en' | undefined {
  return /^#\/(ar|en)(\/|\?|$)/.exec(window.location.hash)?.[1] as 'ar' | 'en' | undefined;
}

@Component({
    selector: 'app-root',
    imports: [RouterOutlet, BidiModule, PageLoadFailedComponent],
    templateUrl: './app.component.html'
})
export class AppComponent implements OnInit {
  title = 'Modernize Angular Admin Tempplate';
  options = this.settings.getOptions();

  // Bound to a [dir] host so components inside the app (mat-menu/select/tooltip triggers)
  // get a Directionality that reacts live to language switches. Overlays opened from
  // services (MatDialog…) use the root one, which AppDirectionality keeps in sync.
  dir = computed(() => this.settings.getOptionsSignal()().dir);

  // Mirror the active language onto <html> (index.html ships lang="en" and no dir), so
  // screen readers use the right language and overlays rendered under <body> — dialogs,
  // menus, selects, datepickers, toasts — get the same direction as the page.
  private readonly document = inject(DOCUMENT);
  private readonly syncHtmlLangDir = effect(() => {
    // Derived from the language alone, so a stale saved `dir` can't pair rtl with English.
    const isArabic = this.settings.getOptionsSignal()().language === 'ar';
    const html = this.document.documentElement;
    html.lang = isArabic ? 'ar' : 'en';
    html.dir = isArabic ? 'rtl' : 'ltr';
  });

  constructor(private settings: CoreService, private translate: TranslateService) {
    // Bootstrap with the URL's language when it has one (#/ar/... or #/en/...), so
    // translate.use() runs once with the same language languageSyncGuard will apply.
    // ngx-translate v14 lets whichever file loads LAST win, so starting with the saved
    // preference and then switching to the URL language could end up on the wrong one.
    const urlLang = langFromUrl();
    if (urlLang && urlLang !== this.settings.getLanguage()) {
      this.settings.setOptions({ language: urlLang, dir: urlLang === 'ar' ? 'rtl' : 'ltr' });
    }
    this.translate.use(this.settings.getOptions().language);

    // Close every open dialog when the session ends, whatever ended it (a 401 in
    // AuthInterceptor, a failed refresh in authGuard, the logout button). Dialogs live
    // in the CDK overlay under <body>, and router.navigate() doesn't fire the
    // popstate/hashchange that closeOnNavigation listens to, so without this an open
    // dialog stays on top of the login page and its backdrop blocks the form (BUG-2509).
    // Runs at the start of logout(), before the redirect to login.
    const dialog = inject(MatDialog);
    const loginService = inject(LoginService);
    loginService.loggingOut$.pipe(takeUntilDestroyed()).subscribe(() => dialog.closeAll());

    // Signed out in another tab (BUG-3173): this tab's session is already cleared, so
    // leave the page now instead of showing its data until the next navigation.
    const router = inject(Router);
    loginService.signedOutElsewhere$.pipe(takeUntilDestroyed()).subscribe(() => {
      const lang = this.settings.getLanguage() === 'en' ? 'en' : 'ar';
      const returnUrl = safeReturnUrl(router.url);
      const reason: SessionEndReason = 'signedOut';
      router.navigate(['/', lang, 'd3', 'login'], {
        queryParams: returnUrl ? { returnUrl, reason } : { reason },
      });
    });

    // A page's chunk failed to load (BUG-4035): ChunkLoadRecoveryService reloads to it, and
    // this shows its "couldn't load" message if it fails again. A page that does load means
    // chunks load again, so the retry is forgotten.
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.hasPage = true;
        this.chunkRecovery.navigationSucceeded();
      }
    });
  }

  readonly chunkRecovery = inject(ChunkLoadRecoveryService);
  private readonly router = inject(Router);
  /** A page is on screen behind the message (false when a direct link failed). */
  hasPage = false;

  retryPageLoad(): void {
    this.chunkRecovery.retry();
  }

  closePageLoadFailed(): void {
    this.chunkRecovery.dismiss(this.router.url);
  }

  ngOnInit() {
    // The browser language is only a fallback when the URL doesn't name one.
    if (!this.settings.hasPreferredLanguage() && !langFromUrl()) {
      this.settings.updateFromBrowserLanguage();
    }

    // App bootstrapped successfully, so a future chunk-load error is a
    // fresh occurrence and should be allowed to trigger another reload.
    sessionStorage.removeItem('chunk-load-error-reloaded');
  }
}
