import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, Subject, of } from 'rxjs';
import { catchError, debounceTime, map, switchMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { toDriverPage } from '../utils/ride-drivers-normalize';
import { RIDE_DRIVERS_LOCAL_DATA } from './ride-drivers.service';

/** The sidebar entry that carries the count (made by splitRideDrivers). */
export const RIDE_APPROVALS_SIDEBAR_KEY = 'ride-drivers-approvals';

/** What waits for a decision: new requests, document renewals and car requests (TAS-3829). */
const PENDING_KEYS = ['pending_review', 'renewal_pending', 'vehicle_change_pending'] as const;

/** How often the count is re-read while the entry is shown and the tab is visible. */
const POLL_MS = 2 * 60_000;
/** A navigation re-reads the count only when the last read is older than this. */
const STALE_MS = 30_000;

/** The sum of what waits for a decision in the relay's `counts`; 0 when it sent none. */
export function pendingApprovals(counts: Partial<Record<string, number | null>> | null | undefined): number {
  if (!counts) return 0;
  return PENDING_KEYS.reduce((sum, key) => {
    const n = counts[key];
    return sum + (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  }, 0);
}

/**
 * TAS-3829: the count on «طلبات الاعتماد» in the sidebar. Read from the captains list's own
 * `counts` (GET api/admin/ride/drivers, one row), so it always agrees with the page's tabs.
 * Separate from SidebarCountsService (api/auth/sidebar/counts, switched off): this entry is made
 * by the frontend and the server's counts don't know it.
 *
 * Asked only while the entry is in the shown menu (RideDrivers.View, Ride platform open). No
 * number while the relay sends no counts, when it refuses (403) or is off; a passing failure
 * keeps the last number. Re-read on navigation (if stale), when the tab comes back into view,
 * every POLL_MS, after a decision on the review page, and from the list page's own answers.
 */
@Injectable({ providedIn: 'root' })
export class RideApprovalsBadgeService {
  // Optional: pages and tests without HttpClient simply get no count.
  private readonly http = inject(HttpClient, { optional: true });
  private readonly url = `${environment.apiBaseUrl}/api/admin/ride/drivers`;

  /** What waits for a decision; 0 shows nothing. */
  readonly count = signal(0);

  private active = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastFetchAt = 0;
  private readonly requests$ = new Subject<void>();

  constructor() {
    this.requests$
      .pipe(
        debounceTime(300),
        switchMap(() => this.read()),
      )
      .subscribe((n) => {
        // Hidden (or signed out) while the call was out: keep showing nothing.
        if (!this.active || n === null) return;
        this.count.set(n);
      });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.refresh();
      });
    }
  }

  /** On while the sidebar shows the entry; off clears the number and stops reading. */
  setActive(on: boolean): void {
    const can = on && !!this.http && !RIDE_DRIVERS_LOCAL_DATA;
    if (can === this.active) return;
    this.active = can;
    if (!can) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.lastFetchAt = 0;
      this.count.set(0);
      return;
    }
    this.refresh(true);
    this.timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') this.refresh(true);
    }, POLL_MS);
  }

  /** `force` skips the staleness check: use it after a decision. */
  refresh(force = false): void {
    if (!this.active) return;
    const now = Date.now();
    if (!force && now - this.lastFetchAt < STALE_MS) return;
    this.lastFetchAt = now;
    this.requests$.next();
  }

  /**
   * The list page's answer (unfiltered by zone / category / documents): same numbers, no extra
   * request. Ignored while the entry isn't shown, or when the answer carries no counts.
   */
  accept(counts: Partial<Record<string, number>> | null | undefined): void {
    if (!this.active || !counts) return;
    this.lastFetchAt = Date.now();
    this.count.set(pendingApprovals(counts));
  }

  /** The count now; null = keep the last one (a passing failure). */
  private read(): Observable<number | null> {
    if (!this.http) return of(null);
    const params = new HttpParams().set('status', 'pending_review').set('pageNumber', '1').set('pageSize', '1');
    return this.http.get<unknown>(this.url, { params }).pipe(
      map((raw) => pendingApprovals(toDriverPage(raw, 1, 1).counts)),
      catchError((err: unknown) => {
        // Refused (no RideDrivers.View), not found or Ride off: no number. Else keep the last.
        const status = err instanceof HttpErrorResponse ? err.status : 0;
        return of([401, 403, 404, 503].includes(status) ? 0 : null);
      }),
    );
  }
}
