import { inject } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  CanActivateChildFn,
  CanActivateFn,
  RedirectCommand,
  Router,
  RouterStateSnapshot,
  UrlSegment,
  UrlTree,
} from '@angular/router';
import { CoreService } from '../services/core.service';
import { TranslateLanguageService } from '../services/translate-language.service';

const SUPPORTED_LANGS = ['ar', 'en'];

/** Top-level paths that live under ':lang' — a URL starting with one of these has no language at all. */
const PATHS_UNDER_LANG = ['d3', 'authentication'];

const isSupported = (lang: string | null | undefined): lang is string =>
  !!lang && SUPPORTED_LANGS.includes(lang);

/** "AR" → "ar", "ar-SA" → "ar", "en_US" → "en"; anything else → null. */
export function normalizeLang(value: string | null | undefined): string | null {
  const base = (value ?? '').split(/[-_]/)[0].toLowerCase();
  return isSupported(base) ? base : null;
}

/**
 * The same URL with a valid language as its first segment (BUG-3965), or null when it already has one.
 * An unsupported code is replaced ("/fr/d3/bookings" → "/ar/d3/bookings"); a URL with no language
 * gets one in front ("/d3/bookings" → "/ar/d3/bookings"). Query params and fragment are kept.
 */
export function withSupportedLang(tree: UrlTree, fallbackLang: string): UrlTree | null {
  const group = tree.root.children['primary'];
  const segments = group?.segments;
  if (!segments?.length) return null;

  const first = segments[0];
  if (isSupported(first.path)) return null;

  const lang = normalizeLang(first.path) ?? fallbackLang;
  if (PATHS_UNDER_LANG.includes(first.path)) {
    segments.unshift(new UrlSegment(lang, {}));
  } else {
    segments[0] = new UrlSegment(lang, first.parameters);
  }
  return tree;
}

/** The language a bad URL falls back to: the saved one, then the current one, then Arabic. */
function fallbackLanguage(core: CoreService): string {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem('preferred_language');
  } catch {}
  if (isSupported(saved)) return saved;
  const current = core.getLanguage();
  return isSupported(current) ? current : 'ar';
}

/**
 * Applies the ':lang' URL segment to CoreService and ngx-translate *before* the
 * matched route's components are created — so the AuthInterceptor's
 * `Accept-Language` header is already correct for the first HTTP request a
 * feature component fires in ngOnInit. Without this, the language was only synced
 * later (on NavigationEnd in AppComponent), so server-localized data came back in
 * the previous language until a manual refresh.
 */
function syncLanguageFromRoute(route: ActivatedRouteSnapshot): boolean {
  const core = inject(CoreService);
  const translate = inject(TranslateLanguageService);

  // ':lang' is not a path-less route, so a deep child snapshot may not carry the
  // param — walk up until we find it.
  let lang: string | null = null;
  for (let r: ActivatedRouteSnapshot | null = route; r && !lang; r = r.parent) {
    lang = r.paramMap.get('lang');
  }

  if (!isSupported(lang)) {
    return true; // languageSyncGuard has already redirected a bad ':lang'
  }

  if (core.getLanguage() !== lang) {
    core.setOptions({ language: lang, dir: lang === 'ar' ? 'rtl' : 'ltr' });
  }
  // Runs on every route level of the navigation: the service makes the repeats no-ops (BUG-4154).
  translate.use(lang);
  return true;
}

export const languageSyncGuard: CanActivateFn = (route, state: RouterStateSnapshot) => {
  if (!isSupported(route.paramMap.get('lang'))) {
    // An unsupported or missing language code (BUG-3965): open the same page under a real one,
    // replacing the bad entry in history so "back" doesn't return to it.
    const router = inject(Router);
    const fixed = withSupportedLang(router.parseUrl(state.url), fallbackLanguage(inject(CoreService)));
    if (fixed) return new RedirectCommand(fixed, { replaceUrl: true });
  }
  return syncLanguageFromRoute(route);
};
export const languageSyncChildGuard: CanActivateChildFn = (route) => syncLanguageFromRoute(route);
