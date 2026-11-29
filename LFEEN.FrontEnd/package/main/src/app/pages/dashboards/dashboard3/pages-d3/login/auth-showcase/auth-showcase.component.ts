import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';

/**
 * The animated brand panel beside the login, forgot-password and reset-password forms:
 * the LFEEN illustration with orbiting icons, the headline, and a "live" activity line
 * that changes every few seconds. Purely decorative (aria-hidden).
 */
@Component({
  selector: 'app-auth-showcase',
  standalone: true,
  imports: [TablerIconsModule, TranslateModule],
  templateUrl: './auth-showcase.component.html',
  styleUrl: './auth-showcase.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
})
export class AuthShowcaseComponent {
  readonly activityKeys = ['booking', 'unit', 'host', 'refund'];
  readonly activityIndex = signal(0);

  constructor() {
    const timer = setInterval(
      () => this.activityIndex.update(i => (i + 1) % this.activityKeys.length),
      3000
    );
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  get activityKey(): string {
    return 'd3.loginPage.sidebar.activity.' + this.activityKeys[this.activityIndex()];
  }
}
