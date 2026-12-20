import { Component, DestroyRef, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { LoginService } from '../../services/login/login.service';
import { SidebarService } from '../../services/sidebar.service';
import { PLATFORMS, PlatformKey, PlatformService } from '../../services/platform.service';

interface PlatformStat {
  labelKey: string;
  tone: 'warning' | 'danger';
}

/** The counts each card will show; values arrive with the platform summary API. */
const PLATFORM_STATS: Record<PlatformKey, PlatformStat[]> = {
  ride: [
    { labelKey: 'd3.platforms.stats.approvals', tone: 'warning' },
    { labelKey: 'd3.platforms.stats.sos', tone: 'danger' },
    { labelKey: 'd3.platforms.stats.tickets', tone: 'warning' },
  ],
  lfeen: [
    { labelKey: 'd3.platforms.stats.buildingsReview', tone: 'warning' },
    { labelKey: 'd3.platforms.stats.openComplaints', tone: 'danger' },
    { labelKey: 'd3.platforms.stats.lateSettlements', tone: 'warning' },
  ],
};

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

  readonly lang = this.router.url.split('/')[1] === 'en' ? 'en' : 'ar';
  readonly dir = this.lang === 'en' ? 'ltr' : 'rtl';

  readonly userName = computed(() => (this.loginService.currentUser()?.fullName as string | undefined) ?? '');

  readonly cards = computed(() =>
    this.platform.available().map((key) => ({
      ...PLATFORMS[key],
      stats: PLATFORM_STATS[key],
      isLast: this.platform.lastUsed() === key,
    }))
  );

  constructor() {
    const title = inject(Title);
    this.translate
      .stream(['d3.header.supervisorTitle', 'd3.platforms.picker.pageTitle'])
      .pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((t) => title.setTitle(`${t['d3.header.supervisorTitle']} | ${t['d3.platforms.picker.pageTitle']}`));
  }

  enter(key: PlatformKey): void {
    this.platform.remember(key);
    const url = key === 'ride' ? `/${this.lang}/d3/ride` : this.sidebarService.adminLandingUrl(this.lang);
    this.router.navigateByUrl(url);
  }

  onAutoOpenChange(event: Event): void {
    this.platform.setAutoOpen((event.target as HTMLInputElement).checked);
  }

  logout(): void {
    this.loginService.logout();
    this.router.navigateByUrl(`/${this.lang}/d3/login`);
  }
}
