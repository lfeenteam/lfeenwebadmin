import { Injectable, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import { PAGE_FLAGS } from '../../../../config/page-flags';

/**
 * The admin's platforms: Lfeen (stays, buildings, hosts) and Lfeen Ride (trips, captains).
 * Same sign-in and identity; each platform has its own sidebar. All of it is behind the
 * `ride` page flag; with the flag off the admin panel is exactly as before.
 */
export type PlatformKey = 'lfeen' | 'ride';

export interface PlatformInfo {
  key: PlatformKey;
  nameKey: string;
  subtitleKey: string;
  icon: string;
}

export const PLATFORMS: Record<PlatformKey, PlatformInfo> = {
  ride: { key: 'ride', nameKey: 'd3.platforms.ride.name', subtitleKey: 'd3.platforms.ride.subtitle', icon: 'car' },
  lfeen: { key: 'lfeen', nameKey: 'd3.platforms.lfeen.name', subtitleKey: 'd3.platforms.lfeen.subtitle', icon: 'home' },
};

const LAST_PLATFORM_KEY = 'd3_last_platform';
const AUTO_OPEN_KEY = 'd3_platform_auto_open';
const SIGNED_OUT_PAGES = /\/d3\/(login|forgot-password|reset-password)(\/|$|\?)/;

export function platformsEnabled(): boolean {
  return !!PAGE_FLAGS['ride'];
}

export function platformOfUrl(url: string): PlatformKey {
  return /\/d3\/ride(\/|$|\?)/.test(url) ? 'ride' : 'lfeen';
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked (private window): the choice just isn't remembered.
  }
}

export function storedLastPlatform(): PlatformKey | null {
  const value = readStorage(LAST_PLATFORM_KEY);
  return value === 'ride' || value === 'lfeen' ? value : null;
}

/** On unless the admin unticked it on the platform picker. */
export function storedAutoOpen(): boolean {
  return readStorage(AUTO_OPEN_KEY) !== 'false';
}

/**
 * Where sign-in lands while the platforms are on (path after the language prefix).
 * null = the usual admin landing page. Until permissions decide which platforms an admin
 * has, every admin has both: the picker the first time, then the last platform used
 * (unless the admin turned that off).
 */
export function platformLandingPath(): string | null {
  if (!platformsEnabled()) return null;
  const last = storedLastPlatform();
  if (!last || !storedAutoOpen()) return '/d3/platforms';
  return last === 'ride' ? '/d3/ride' : null;
}

@Injectable({ providedIn: 'root' })
export class PlatformService {
  private router = inject(Router);

  readonly enabled = platformsEnabled();

  /** Platforms this admin can open. Permissions will narrow this; for now both. */
  readonly available = computed<PlatformKey[]>(() => (this.enabled ? ['ride', 'lfeen'] : ['lfeen']));

  readonly current = signal<PlatformKey>(platformOfUrl(this.router.url));
  readonly lastUsed = signal<PlatformKey | null>(storedLastPlatform());
  readonly autoOpen = signal<boolean>(storedAutoOpen());

  constructor() {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        const url = event.urlAfterRedirects;
        if (url.includes('/d3/platforms')) return;
        const platform = platformOfUrl(url);
        this.current.set(platform);
        if (this.enabled && url.includes('/d3/') && !SIGNED_OUT_PAGES.test(url)) {
          this.remember(platform);
        }
      });
  }

  remember(platform: PlatformKey): void {
    this.lastUsed.set(platform);
    writeStorage(LAST_PLATFORM_KEY, platform);
  }

  setAutoOpen(value: boolean): void {
    this.autoOpen.set(value);
    writeStorage(AUTO_OPEN_KEY, String(value));
  }
}
