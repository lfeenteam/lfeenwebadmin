import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

/** Same key the inline script in index.html reads before Angular starts (no white flash). */
export const THEME_STORAGE_KEY = 'lfeen_theme';

/**
 * Light / dark mode for the whole admin.
 *
 * The colours themselves live in CSS variables (src/assets/scss/d3/_palette.scss); this
 * service only decides which set applies, by putting `dark-theme` or `light-theme` on
 * <html>. "system" follows the device setting and keeps following it while the page is open.
 *
 * Canvas-drawn charts (ApexCharts, amCharts) can't read CSS variables, so they read the
 * resolved value with `color('--d3-…')` and redraw when `resolved()` changes.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly media = window.matchMedia('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.media.matches);

  readonly preference = signal<ThemePreference>(readPreference());
  readonly resolved = computed<ResolvedTheme>(() => {
    const pref = this.preference();
    return pref === 'system' ? (this.systemDark() ? 'dark' : 'light') : pref;
  });
  readonly isDark = computed(() => this.resolved() === 'dark');

  constructor() {
    const onChange = (e: MediaQueryListEvent) => {
      this.systemDark.set(e.matches);
      this.apply();
    };
    this.media.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() => this.media.removeEventListener('change', onChange));
    this.apply();
  }

  /**
   * Set the <html> class right away (not in an effect), so anything recomputed after a
   * switch — like chart colours read with `color()` — already sees the new values.
   */
  private apply(): void {
    const dark = this.isDark();
    const root = document.documentElement;
    root.classList.toggle('dark-theme', dark);
    root.classList.toggle('light-theme', !dark);
  }

  setPreference(pref: ThemePreference): void {
    this.preference.set(pref);
    this.apply();
    try {
      localStorage.setItem(THEME_STORAGE_KEY, pref);
    } catch {
      // storage blocked (private mode) — the choice still applies for this visit
    }
  }

  toggle(): void {
    this.setPreference(this.isDark() ? 'light' : 'dark');
  }

  /**
   * The current value of a colour variable, e.g. `color('--d3-ink-900')` → `#F0F0EF` in dark.
   * Read it inside a computed/effect that also reads `resolved()` so it updates on a switch.
   */
  color(variable: string, fallback = ''): string {
    return getComputedStyle(document.documentElement).getPropertyValue(variable).trim() || fallback;
  }
}

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore
  }
  return 'system';
}
