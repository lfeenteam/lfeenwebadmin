import { Injectable, Injector, inject } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { LoginService } from '../../../services/login/login.service';
import { AdminSearchService } from '../../../services/admin-search.service';

/**
 * BUG-4114: settlement lines name the bookings of a group payment by number only, while the
 * bookings page opens a booking by its id (bookings?booking=<id>, TAS-2999). Each number is
 * looked up once through the header's search (GET admin/search, which resolves extension-hold
 * numbers to the real booking too) and turned into a new-tab link — same link as TAS-3848.
 * A number that can't be resolved (no bookings access, not found, request failed) has no link:
 * the screen shows it as plain text, never a link to a missing booking.
 */
@Injectable({ providedIn: 'root' })
export class BookingNumberLinksService {
  /**
   * Dependencies are resolved on first use only: injecting this service (every settlement dialog
   * does) must not pull in the search's HttpClient for a payout with no group payment.
   */
  private injector = inject(Injector);
  private get login(): LoginService { return this.injector.get(LoginService); }
  private get search(): AdminSearchService { return this.injector.get(AdminSearchService); }
  private get router(): Router { return this.injector.get(Router); }
  private get location(): Location { return this.injector.get(Location); }

  /** number → bookingId (null = looked up, not found). Kept for the session: a booking's id never changes. */
  private readonly cache = new Map<string, string | null>();

  /** Same rule as the bookings route guard (pageAccessGuard('bookings')). */
  canOpenBookings(): boolean {
    return canAccessPage(PAGE_ACCESS.bookings, this.login.permissions(), this.login.sidebar());
  }

  /** number → href for every number that resolved; emits once. Empty without bookings access. */
  resolve(numbers: readonly string[]): Observable<Record<string, string>> {
    const unique = [...new Set(numbers.map(n => n.trim()).filter(Boolean))];
    if (!unique.length || !this.canOpenBookings()) return of({});
    return forkJoin(unique.map(n => this.bookingIdOf(n).pipe(map(id => [n, id] as const)))).pipe(
      map(pairs => {
        const links: Record<string, string> = {};
        for (const [n, id] of pairs) if (id) links[n] = this.hrefOf(id);
        return links;
      }),
    );
  }

  private bookingIdOf(number: string): Observable<string | null> {
    if (this.cache.has(number)) return of(this.cache.get(number) ?? null);
    return this.search.search(number, 5, ['bookings']).pipe(
      map(res => {
        const items = res.bookings?.items ?? [];
        // Exact number first; a server that matched by number but didn't echo it gets its single hit.
        const hit = items.find(i => String(i.ids?.bookingNumber ?? '').trim() === number)
          ?? (items.length === 1 && !items[0].ids?.bookingNumber ? items[0] : undefined);
        const id = hit?.ids?.bookingId != null ? String(hit.ids.bookingId).trim() || null : null;
        this.cache.set(number, id);
        return id;
      }),
      // Not cached: a passing failure may succeed on the next open.
      catchError(() => of(null)),
    );
  }

  private hrefOf(bookingId: string): string {
    const lang = this.router.url.split('/')[1] || 'ar';
    const tree = this.router.createUrlTree(['/', lang, 'd3', 'bookings'], { queryParams: { booking: bookingId } });
    // Hash routing in the app: prepareExternalUrl gives "#/ar/d3/bookings?booking=…".
    return this.location.prepareExternalUrl(this.router.serializeUrl(tree));
  }
}
