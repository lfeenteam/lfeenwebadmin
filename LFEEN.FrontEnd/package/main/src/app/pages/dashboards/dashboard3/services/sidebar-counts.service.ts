import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, switchMap } from 'rxjs/operators';
import { environment } from 'src/environments/environment';
import { LoginService } from './login/login.service';

/**
 * Off until the backend's counts match their pages (TAS-2711): the numbers didn't agree
 * with the lists, and `bookings` counts reported reviews, not bookings. While off, nothing
 * is requested and the sidebar shows no counts or dots. Set to true to bring them back.
 */
export const SIDEBAR_COUNTS_ENABLED = false;

/** How often the counts are re-read while the admin has the page open. */
const POLL_MS = 2 * 60_000;
/** A navigation re-reads the counts only when the last read is older than this. */
const STALE_MS = 30_000;

/**
 * Pending-work counts shown on the sidebar (TAS-2711): `{ "<sidebar key>": count }`,
 * already limited by the server to the pages this admin may open. A separate light call
 * because the sidebar itself is only fetched at sign-in.
 *
 * Re-read when the layout opens, on navigation (if stale), after a mutating request on a
 * counted page (SidebarCountsInterceptor), when the tab comes back into view, and every
 * POLL_MS. A failed read keeps the last counts and shows no error — the badges are a hint.
 */
@Injectable({ providedIn: 'root' })
export class SidebarCountsService {
  private readonly http = inject(HttpClient);
  private readonly loginService = inject(LoginService);
  private readonly url = `${environment.apiBaseUrl}/api/auth/sidebar/counts`;

  readonly counts = signal<Record<string, number>>({});

  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastFetchAt = 0;
  private readonly requests$ = new Subject<void>();

  constructor() {
    this.requests$
      .pipe(
        // Several mutations in a row (or a navigation right after one) make one call.
        debounceTime(400),
        switchMap(() =>
          this.http.get<unknown>(this.url).pipe(catchError(() => of(null)))
        )
      )
      .subscribe(response => {
        // Signed out while the call was out: don't show the previous admin's numbers.
        if (!this.running || response === null) return;
        this.counts.set(normalizeCounts(response));
      });

    this.loginService.loggingOut$.subscribe(() => this.stop());

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.refresh();
      });
    }
  }

  /** Starts polling for the signed-in admin; calling it again is a no-op. */
  start(): void {
    if (!SIDEBAR_COUNTS_ENABLED || this.running) return;
    this.running = true;
    this.refresh(true);
    this.timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') this.refresh(true);
    }, POLL_MS);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.lastFetchAt = 0;
    this.counts.set({});
  }

  /** `force` skips the staleness check — use it after an action that changes a count. */
  refresh(force = false): void {
    if (!this.running || !this.loginService.isLoggedIn()) return;
    const now = Date.now();
    if (!force && now - this.lastFetchAt < STALE_MS) return;
    this.lastFetchAt = now;
    this.requests$.next();
  }

  count(key: string | undefined | null): number {
    return key ? this.counts()[key] ?? 0 : 0;
  }
}

/** Keeps only positive whole numbers; tolerates the counts arriving wrapped in `data`. */
function normalizeCounts(response: unknown): Record<string, number> {
  const source = (response as { data?: unknown })?.data && typeof (response as { data?: unknown }).data === 'object'
    ? (response as { data: Record<string, unknown> }).data
    : (response as Record<string, unknown>);
  const result: Record<string, number> = {};
  if (!source || typeof source !== 'object') return result;
  for (const [key, value] of Object.entries(source)) {
    const n = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(n) && n > 0) result[key] = Math.floor(n);
  }
  return result;
}
