import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, map } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { RowLinkService } from 'src/app/services/row-link.service';
import { AdminNotificationsStore } from './admin-notifications-store.service';
import { HttpClient } from '@angular/common/http';
import { environment } from 'src/environments/environment';
import { UnitApiDetailItem } from '../interfaces/unit-card.model';
import { PropertyDetailResponse } from '../interfaces/building-card.model';
import { AdminNotification } from '../interfaces/admin-notification.model';
import {
  NotificationDestination,
  REFERENCE_RESOLVED_TYPES,
  routeFor,
  unitReviewDestination,
} from '../pages-d3/notifications/notification-presentation';

/**
 * Opens a notification's target — shared by the notifications page and the header's
 * notifications dropdown so both behave the same: mark as read (fire-and-forget), then
 * navigate; property/unit notifications carry a GUID that is resolved to the numeric
 * review route first, falling back to their list page when the lookup fails.
 */
@Injectable({ providedIn: 'root' })
export class NotificationNavigator {
  private readonly store = inject(AdminNotificationsStore);
  private readonly router = inject(Router);
  private readonly rowLinks = inject(RowLinkService);
  private readonly settings = inject(CoreService);
  // Plain GETs rather than UnitsService / BuildingReviewService: injecting those from the
  // header would create them at login and fire their list requests on the dashboard (BUG-3353).
  private readonly http = inject(HttpClient);
  private readonly apiBase = `${environment.apiBaseUrl}/api`;

  private readonly lang = computed(() => this.settings.getOptionsSignal()().language);

  /** The notification whose unit/property is being looked up before navigating. */
  readonly openingId = signal<string | null>(null);

  /** Resolves true once navigation has been started (false: no destination / busy). */
  open(item: AdminNotification, onNavigate?: () => void): boolean {
    // A unit/property lookup is in flight — ignore further clicks until it lands.
    if (this.openingId()) return false;
    // Fire-and-forget: a failed mark-as-read must not block navigation.
    this.store.markAsRead(item.id);
    const fallback = routeFor(item);
    if (!fallback) return false;

    const lookup = this.resolveDestination(item);
    if (!lookup) {
      this.navigate(fallback);
      onNavigate?.();
      return true;
    }
    this.openingId.set(item.id);
    lookup.subscribe({
      next: destination => { this.openingId.set(null); this.navigate(destination); onNavigate?.(); },
      // Deleted or unreachable listing: land on its list rather than an empty review page.
      error: () => { this.openingId.set(null); this.navigate(fallback); onNavigate?.(); },
    });
    return true;
  }

  /**
   * Opens the notification's target in a new tab (Ctrl/⌘+click or middle click, BUG-4026);
   * this page stays where it is. The tab is opened right away — a tab opened after the
   * unit/property lookup would be blocked as a popup — and pointed at the target once known.
   */
  openInNewTab(item: AdminNotification): void {
    const fallback = routeFor(item);
    if (!fallback) return;
    this.store.markAsRead(item.id);

    const lookup = this.resolveDestination(item);
    if (!lookup) {
      window.open(this.hrefOf(fallback), '_blank', 'noopener');
      return;
    }
    const tab = window.open('', '_blank');
    if (!tab) return;
    tab.opener = null;
    lookup.subscribe({
      next: destination => { tab.location.href = this.hrefOf(destination); },
      error: () => { tab.location.href = this.hrefOf(fallback); },
    });
  }

  hasDestination(item: AdminNotification): boolean {
    return routeFor(item) !== null;
  }

  // The notification carries the listing's GUID; the review pages (and every section and
  // decision call they make) need the numeric ids, which the GUID lookup returns.
  private resolveDestination(item: AdminNotification): Observable<NotificationDestination> | null {
    const id = item.referenceId;
    if (!id || !item.referenceType || !REFERENCE_RESOLVED_TYPES.has(item.referenceType)) return null;
    if (item.referenceType === 'Unit') {
      return this.http.get<UnitApiDetailItem>(`${this.apiBase}/units/${id}`).pipe(
        map(unit => unitReviewDestination(unit)),
      );
    }
    return this.http.get<PropertyDetailResponse>(`${this.apiBase}/properties/${id}`).pipe(
      map(property => ({ commands: ['build-review', String(property.propertyId)] })),
    );
  }

  private navigate(destination: NotificationDestination): void {
    this.router.navigate([`/${this.lang()}`, 'd3', ...destination.commands], {
      queryParams: destination.queryParams,
    });
  }

  /** The full address of a destination, for a new tab. */
  private hrefOf(destination: NotificationDestination): string {
    const tree = this.router.createUrlTree([`/${this.lang()}`, 'd3', ...destination.commands], {
      queryParams: destination.queryParams,
    });
    return new URL(this.rowLinks.href(tree), window.location.href).href;
  }
}
