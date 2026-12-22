import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { NavigationEnd, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';
import { CoreService } from 'src/app/services/core.service';
import { TranslateLanguageService } from 'src/app/services/translate-language.service';
import { LoginService } from '../../services/login/login.service';
import { SidebarService } from '../../services/sidebar.service';
import { PLATFORMS, PlatformKey, PlatformService, PlatformSummaryItem } from '../../services/platform.service';

/**
 * Platform picker (design A0-02): shown after sign-in to an admin with more than one
 * platform, unless they chose to open the last one automatically. Full page, outside
 * the sidebar layout.
 */
@Component({
  selector: 'app-platform-picker',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './platform-picker.component.html',
  styleUrl: './platform-picker.component.scss',
})
export class PlatformPickerComponent {
  readonly platform = inject(PlatformService);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private loginService = inject(LoginService);
  private sidebarService = inject(SidebarService);
  private settings = inject(CoreService);
  private translateLanguage = inject(TranslateLanguageService);

  /** From the URL; follows the English / العربية switch. */
  readonly lang = signal<'ar' | 'en'>(this.langOf(this.router.url));
  readonly dir = computed(() => (this.lang() === 'en' ? 'ltr' : 'rtl'));

  readonly userName = computed(() => (this.loginService.currentUser()?.fullName as string | undefined) ?? '');
  readonly greetingKey = new Date().getHours() < 12 ? 'morning' : 'evening';

  /** The Ride route animation is SVG (CSS can't stop it): shown finished, not moving, while Reduce Motion is on. */
  readonly reducedMotion = signal(false);

  /**
   * The Ride picture without its dotted route and pin (assets/images/platforms/ride-scene.png),
   * which the card draws and animates itself. Until that file exists the card shows the
   * full picture (ride.png) with no animation, so the route never appears twice.
   */
  readonly rideScene = signal<'loading' | 'ready' | 'missing'>('loading');

  /** Illustrations that failed to load (not exported yet): the card shows its icon instead. */
  readonly missingArt = signal<ReadonlySet<PlatformKey>>(new Set());

  /**
   * GET api/admin/platforms/summary, per platform. A count the admin may not see is simply
   * absent; null = its source didn't answer ("—"). `loading` shows placeholders; on failure
   * the cards show no counts and still open their platform.
   */
  readonly summaryState = signal<'loading' | 'ready' | 'failed'>('loading');
  private summaryItems = signal<Partial<Record<PlatformKey, PlatformSummaryItem[]>>>({});

  /**
   * The labels come translated by the server (Accept-Language), so the counts are read again
   * whenever the language changes on this page (BUG-4588). `summaryLang` is the language the
   * last request went out in; a newer request cancels an older one still in flight.
   */
  private summaryLang: string | null = null;
  private summarySub?: Subscription;

  readonly cards = computed(() =>
    this.platform.available().map((key) => ({
      ...PLATFORMS[key],
      categoryKey: `d3.platforms.${key}.category`,
      art: `assets/images/platforms/${key}.png`,
      stats: this.summaryItems()[key] ?? [],
      isLast: this.platform.lastUsed() === key,
    }))
  );

  constructor() {
    const destroyRef = inject(DestroyRef);
    const title = inject(Title);
    this.translate
      .stream(['d3.header.supervisorTitle', 'd3.platforms.picker.pageTitle'])
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe((t) => title.setTitle(`${t['d3.header.supervisorTitle']} | ${t['d3.platforms.picker.pageTitle']}`));

    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed(destroyRef))
      .subscribe((e) => {
        this.lang.set(this.langOf(e.urlAfterRedirects));
        // The language guard has already applied the new language before NavigationEnd,
        // so a new request goes out with the new Accept-Language.
        if (this.settings.getLanguage() !== this.summaryLang) this.loadSummary();
      });

    // Platforms first (a direct visit may come before they were read), then their counts.
    this.platform.load().pipe(takeUntilDestroyed(destroyRef)).subscribe();
    this.loadSummary();
    destroyRef.onDestroy(() => this.summarySub?.unsubscribe());

    const motionQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
    if (motionQuery) {
      this.reducedMotion.set(motionQuery.matches);
      const onChange = (e: MediaQueryListEvent) => this.reducedMotion.set(e.matches);
      motionQuery.addEventListener('change', onChange);
      destroyRef.onDestroy(() => motionQuery.removeEventListener('change', onChange));
    }
  }

  private loadSummary(): void {
    this.summarySub?.unsubscribe();
    this.summaryLang = this.settings.getLanguage();
    this.summaryState.set('loading');
    this.summarySub = this.platform.summary().subscribe({
      next: (summary) => {
        const byKey: Partial<Record<PlatformKey, PlatformSummaryItem[]>> = {};
        for (const p of summary?.platforms ?? []) byKey[p.key] = p.items ?? [];
        this.summaryItems.set(byKey);
        this.summaryState.set('ready');
      },
      error: () => {
        // No labels from the previous language left behind.
        this.summaryItems.set({});
        this.summaryState.set('failed');
      },
    });
  }

  private langOf(url: string): 'ar' | 'en' {
    return url.split('/')[1] === 'en' ? 'en' : 'ar';
  }

  onArtError(key: PlatformKey): void {
    this.missingArt.update((set) => new Set(set).add(key));
  }

  enter(key: PlatformKey): void {
    this.platform.remember(key);
    const lang = this.lang();
    const url = key === 'ride' ? this.sidebarService.rideLandingUrl(lang) : this.sidebarService.adminLandingUrl(lang);
    this.router.navigateByUrl(url);
  }

  onAutoOpenChange(event: Event): void {
    this.platform.setAutoOpen((event.target as HTMLInputElement).checked);
  }

  /** Same switch as the dashboard header: swap the URL's language and apply it once there. */
  switchLanguage(): void {
    const next = this.lang() === 'ar' ? 'en' : 'ar';
    const target = this.router.url.replace(/^\/(ar|en)(?=\/|$)/, `/${next}`);
    this.router.navigateByUrl(target).then(
      (ok) => {
        if (!ok) return;
        this.settings.setOptions({ language: next, dir: next === 'ar' ? 'rtl' : 'ltr' }, true);
        this.translateLanguage.use(next);
      },
      () => {}
    );
  }

  logout(): void {
    const lang = this.lang();
    this.loginService.logout();
    this.router.navigateByUrl(`/${lang}/d3/login`);
  }
}
