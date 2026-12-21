import { Component, EventEmitter, Input, Output, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { PLATFORMS, PlatformKey, PlatformService } from '../../../pages/dashboards/dashboard3/services/platform.service';
import { SidebarService } from '../../../pages/dashboards/dashboard3/services/sidebar.service';

/**
 * The current platform at the top of the sidebar (Lfeen / Lfeen Ride). With more than one
 * platform it opens a menu to switch; with one it is a plain label.
 */
@Component({
  selector: 'app-platform-switcher',
  standalone: true,
  imports: [MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './platform-switcher.component.html',
  styleUrl: './platform-switcher.component.scss',
})
export class PlatformSwitcherComponent {
  /** The collapsed (icon-only) sidebar: show the platform's icon alone. */
  @Input() iconOnly = false;
  /** Emitted after a navigation, so the mobile drawer can close. */
  @Output() navigated = new EventEmitter<void>();

  readonly platform = inject(PlatformService);
  private router = inject(Router);
  private sidebarService = inject(SidebarService);

  readonly current = computed(() => PLATFORMS[this.platform.current()]);
  readonly options = computed(() => this.platform.available().map((key) => PLATFORMS[key]));
  readonly canSwitch = computed(() => this.platform.available().length > 1);

  private lang(): string {
    return this.router.url.split('/')[1] === 'en' ? 'en' : 'ar';
  }

  open(key: PlatformKey): void {
    const lang = this.lang();
    this.platform.remember(key);
    const url = key === 'ride' ? this.sidebarService.rideLandingUrl(lang) : this.sidebarService.adminLandingUrl(lang);
    this.router.navigateByUrl(url);
    this.navigated.emit();
  }

  openPicker(): void {
    this.router.navigateByUrl(`/${this.lang()}/d3/platforms`);
    this.navigated.emit();
  }
}
