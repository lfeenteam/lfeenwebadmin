import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { CanActivateFn, NavigationEnd, Router } from '@angular/router';
import { Observable, of } from 'rxjs';
import { catchError, filter, map, tap } from 'rxjs/operators';
import { environment } from '../../../../../environments/environment';
import { PAGE_FLAGS } from '../../../../config/page-flags';
import { LoginService } from './login/login.service';

/**
 * The admin's platforms (TAS-3677): Lfeen (stays, buildings, hosts) and Lfeen Ride (trips,
 * captains). Same sign-in; each platform has its own sidebar. The server decides which
 * platforms an admin has from their permissions (GET api/auth/platforms). All of it is
 * behind the `ride` page flag; with the flag off the admin panel is exactly as before.
 */
export type PlatformKey = 'lfeen' | 'ride';

/** A sidebar entry's platform; `shared` = team and oversight pages, shown on every platform. */
export type PlatformScope = PlatformKey | 'shared';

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

/** GET api/auth/platforms */
export interface PlatformsResponse {
  platforms: { key: PlatformKey; name: string; description: string }[];
  defaultPlatform: PlatformKey;
  showPicker: boolean;
}

/** GET api/admin/platforms/summary: counts per platform for the picker cards. */
export interface PlatformSummaryItem {
  key: string;
  label: string;
  /** null = its source didn't answer: show "—". */
  count: number | null;
  severity: 'normal' | 'critical';
}

export interface PlatformSummary {
  platforms: { key: PlatformKey; name: string; description: string; items: PlatformSummaryItem[] }[];
}

const PLATFORMS_KEY = 'd3_platforms';
const LAST_PLATFORM_KEY = 'd3_last_platform';
const AUTO_OPEN_KEY = 'd3_platform_auto_open';
const SIGNED_OUT_PAGES = /\/d3\/(login|forgot-password|reset-password)(\/|$|\?)/;

const isPlatformKey = (value: unknown): value is PlatformKey => value === 'lfeen' || value === 'ride';

export function platformsEnabled(): boolean {
  return !!PAGE_FLAGS['ride'];
}

/**
 * TAS-3541: while api/auth/platforms doesn't list Lfeen Ride for the admin yet, the switcher
 * still offers it (only where the `ride` page flag is on, i.e. not in production) so Ride's
 * local pages can be opened and tested.
 * TAS-3677: only against a server from before the platforms (see serverSendsPlatforms). Once
 * the server tags its sidebar with platforms, it decides from the admin's permissions and
 * nothing is added here, so an admin without Ride permissions doesn't get Ride.
 */
export const RIDE_PLATFORM_LOCAL = true;

/**
 * Whether the sidebar payload comes from a server that knows the platforms: it tags its
 * entries with `platform` (TAS-3677). An older server sends no such field anywhere.
 */
export function serverSendsPlatforms(sidebar: readonly unknown[] | null | undefined): boolean {
  const tagged = (items: readonly unknown[] | null | undefined): boolean =>
    Array.isArray(items) &&
    items.some((raw) => {
      const item = raw as { platform?: unknown; group?: { platform?: unknown } | null; children?: unknown[] } | null;
      return !!item && (typeof item.platform === 'string' || typeof item.group?.platform === 'string' || tagged(item.children));
    });
  return tagged(sidebar);
}

/** Lfeen Ride is offered locally: an older server's answer left it out (TAS-3541). */
export function rideAddedLocally(serverKeys: readonly PlatformKey[], sidebar?: readonly unknown[] | null): boolean {
  return platformsEnabled() && RIDE_PLATFORM_LOCAL && !serverKeys.includes('ride') && !serverSendsPlatforms(sidebar);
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

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked (private window): the choice just isn't remembered.
  }
}

/** Keeps only platforms this frontend knows; null for anything unreadable. */
function normalizePlatforms(raw: unknown): PlatformsResponse | null {
  const value = raw as Partial<PlatformsResponse> | null;
  if (!value || !Array.isArray(value.platforms)) return null;
  const platforms = value.platforms.filter((p) => p && isPlatformKey(p.key));
  if (!platforms.length) return null;
  const defaultPlatform = isPlatformKey(value.defaultPlatform) && platforms.some((p) => p.key === value.defaultPlatform)
    ? value.defaultPlatform
    : platforms[0].key;
  return { platforms, defaultPlatform, showPicker: !!value.showPicker && platforms.length > 1 };
}

/** The admin's platforms as last read from the server (stored next to the session). */
export function storedPlatforms(): PlatformsResponse | null {
  const raw = readStorage(PLATFORMS_KEY);
  if (!raw) return null;
  try {
    return normalizePlatforms(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function storedLastPlatform(): PlatformKey | null {
  const value = readStorage(LAST_PLATFORM_KEY);
  return isPlatformKey(value) ? value : null;
}

/**
 * Off until the admin ticks it on the platform picker. Ticked: every sign-in opens the last
 * platform without asking (a sign-out too). Unticked: every sign-in shows the picker.
 */
export function storedAutoOpen(): boolean {
  return readStorage(AUTO_OPEN_KEY) === 'true';
}

/**
 * Where sign-in lands while the platforms are on. null = the usual Lfeen admin landing.
 * - one platform: straight into it (no picker, no switcher);
 * - several: the last platform used if auto-open is on and it is still theirs, else the picker.
 */
export function platformLanding(): PlatformKey | 'picker' | null {
  if (!platformsEnabled()) return null;
  const info = storedPlatforms();
  if (!info) return null;
  const keys = info.platforms.map((p) => p.key);
  if (!info.showPicker) return info.defaultPlatform;
  const last = storedLastPlatform();
  if (last && keys.includes(last) && storedAutoOpen()) return last;
  return 'picker';
}

/**
 * The open platform for code that only filters by it (search, notifications), with no
 * dependencies so it can be injected anywhere. Filled by PlatformService. null while the
 * platforms are off (ride page flag): nothing is filtered and every request stays as before.
 */
@Injectable({ providedIn: 'root' })
export class ActivePlatform {
  readonly key = signal<PlatformKey | null>(null);
}

@Injectable({ providedIn: 'root' })
export class PlatformService {
  private router = inject(Router);
  private http = inject(HttpClient);
  private loginService = inject(LoginService);
  private active = inject(ActivePlatform);

  readonly enabled = platformsEnabled();

  /** The server's answer for this admin; null until read. */
  readonly info = signal<PlatformsResponse | null>(storedPlatforms());

  /** Platforms this admin can open, in the server's order. Lfeen alone until read. */
  readonly available = computed<PlatformKey[]>(() => {
    if (!this.enabled) return ['lfeen'];
    const keys = this.info()?.platforms.map((p) => p.key) ?? ['lfeen'];
    return rideAddedLocally(keys, this.loginService.sidebar()) ? [...keys, 'ride'] : keys;
  });

  readonly current = signal<PlatformKey>(platformOfUrl(this.router.url));
  readonly lastUsed = signal<PlatformKey | null>(storedLastPlatform());
  readonly autoOpen = signal<boolean>(storedAutoOpen());

  constructor() {
    if (this.enabled) this.active.key.set(this.current());

    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        const url = event.urlAfterRedirects;
        if (url.includes('/d3/platforms')) return;
        const platform = platformOfUrl(url);
        this.current.set(platform);
        if (this.enabled) this.active.key.set(platform);
        if (this.enabled && url.includes('/d3/') && !SIGNED_OUT_PAGES.test(url)) {
          this.remember(platform);
        }
      });

    // The platforms belong to the signed-in admin: forget them on sign-out.
    this.loginService.loggingOut$.subscribe(() => {
      this.info.set(null);
      writeStorage(PLATFORMS_KEY, null);
    });

    // A session from before this feature (or another tab's sign-in): read them now.
    if (this.enabled && this.loginService.isLoggedIn()) {
      this.load().subscribe();
    }
  }

  /** Reads the admin's platforms; on failure keeps what was known. Never errors. */
  load(): Observable<PlatformsResponse | null> {
    if (!this.enabled) return of(null);
    return this.http.get<PlatformsResponse>(`${environment.apiBaseUrl}/api/auth/platforms`).pipe(
      map((raw) => normalizePlatforms(raw)),
      tap((info) => {
        if (!info) return;
        this.info.set(info);
        writeStorage(PLATFORMS_KEY, JSON.stringify(info));
      }),
      catchError(() => of(this.info()))
    );
  }

  summary(): Observable<PlatformSummary> {
    return this.http.get<PlatformSummary>(`${environment.apiBaseUrl}/api/admin/platforms/summary`);
  }

  remember(platform: PlatformKey): void {
    if (!this.available().includes(platform)) return;
    this.lastUsed.set(platform);
    writeStorage(LAST_PLATFORM_KEY, platform);
  }

  setAutoOpen(value: boolean): void {
    this.autoOpen.set(value);
    writeStorage(AUTO_OPEN_KEY, String(value));
  }
}

/** /d3/ride only for admins who have Lfeen Ride; others go to their own landing page. */
export const ridePlatformGuard: CanActivateFn = (_route, state) => {
  const platform = inject(PlatformService);
  const router = inject(Router);
  const lang = state.url.split('/')[1] === 'en' ? 'en' : 'ar';
  const decide = () => (platform.available().includes('ride') ? true : router.parseUrl(`/${lang}/d3/no-access`));
  return platform.info() ? decide() : platform.load().pipe(map(decide));
};
