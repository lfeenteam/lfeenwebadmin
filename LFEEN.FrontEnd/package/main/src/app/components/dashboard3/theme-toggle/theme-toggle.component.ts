import { Component, inject, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatMenuModule } from '@angular/material/menu';
import { ThemePreference, ThemeService } from 'src/app/services/theme.service';

/**
 * Light / dark / same-as-device switch: a button that opens a small menu.
 * Used in the page header (`variant="header"`) and on the sign-in pages (`variant="auth"`),
 * so both behave the same and share ThemeService's saved choice.
 */
@Component({
  selector: 'app-d3-theme-toggle',
  standalone: true,
  imports: [MatMenuModule, TablerIconsModule, TranslateModule],
  templateUrl: './theme-toggle.component.html',
  styleUrl: './theme-toggle.component.scss',
})
export class ThemeToggleComponent {
  readonly theme = inject(ThemeService);

  /** header: 40px square like the other header buttons · auth: 44px round like the language pill. */
  readonly variant = input<'header' | 'auth'>('header');

  readonly options: { value: ThemePreference; label: string; icon: string }[] = [
    { value: 'light', label: 'd3.header.themeLight', icon: 'sun' },
    { value: 'dark', label: 'd3.header.themeDark', icon: 'moon' },
    { value: 'system', label: 'd3.header.themeSystem', icon: 'device-desktop' },
  ];
}
