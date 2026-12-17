import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Observable, catchError, map, of, switchMap } from 'rxjs';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import {
  OfferConfirmDialogComponent,
  OfferConfirmDialogData,
} from '../../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';

// The catalog only has two flags, so only three states exist:
//   active    = isActive && isAvailable
//   suspended = isActive && !isAvailable   (exists, but merchants can't subscribe right now)
//   stopped   = !isActive                  (soft-deleted)
export type ServiceState = 'active' | 'suspended' | 'stopped';

export function serviceStateOf(item: { isActive: boolean; isAvailable: boolean }): ServiceState {
  if (!item.isActive) return 'stopped';
  return item.isAvailable ? 'active' : 'suspended';
}

const SEVERITY: Record<ServiceState, number> = { active: 0, suspended: 1, stopped: 2 };

/**
 * BUG-4345: a move to a stricter state (active → suspended → stopped) changes the service for
 * every merchant, so it's confirmed first. Going back to a lighter state isn't.
 */
export function stateChangeNeedsConfirm(from: ServiceState, to: ServiceState): boolean {
  return SEVERITY[to] > SEVERITY[from];
}

/** Enough to count every line of a service in one request; more lines → the count is left out. */
const COUNT_PAGE_SIZE = 100;

/**
 * Active subscriber lines of a service, or null when they can't all be counted (request failed,
 * or more than one page). /{id}/subscribers has no status filter, so it's counted here.
 */
export function activeSubscriberCount(service: SubscriptionsService, subscriptionServiceId: number): Observable<number | null> {
  return service.getServiceSubscribers(subscriptionServiceId, { pageNumber: 1, pageSize: COUNT_PAGE_SIZE }).pipe(
    map(page => page.totalPages > 1 || page.totalCount > page.data.length
      ? null
      : page.data.filter(s => (s.status ?? '').toLowerCase() === 'active').length),
    catchError(() => of(null)),
  );
}

const KEY = 'd3.subscriptions.serviceSettings.stateChange.';

/** The dialog's text for a move to `to` (never 'active' — that isn't confirmed). */
export function stateChangeDialogData(to: ServiceState, name: string, count: number | null, lang: string): OfferConfirmDialogData {
  const stop = to === 'stopped';
  return {
    title: KEY + (stop ? 'stopTitle' : 'suspendTitle'),
    message: KEY + (stop ? 'stopMessage' : 'suspendMessage') + (count === null ? 'NoCount' : ''),
    messageParams: { name, count: count === null ? '' : formatLocalizedNumber(count, lang) },
    confirmLabel: KEY + (stop ? 'stopConfirm' : 'suspendConfirm'),
    icon: stop ? 'power' : 'player-pause',
    tone: stop ? 'danger' : 'warning',
  };
}

/**
 * Counts the service's active subscribers, then asks before moving it to `to`.
 * Emits true only when the admin confirmed; cancel / close / Esc emit false.
 */
export function confirmServiceStateChange(
  deps: { dialog: MatDialog; subscriptions: SubscriptionsService; translate: TranslateService },
  item: { id: number; nameAr: string; nameEn: string },
  to: ServiceState,
): Observable<boolean> {
  const lang = deps.translate.currentLang;
  const name = (lang === 'en' ? item.nameEn : item.nameAr) || item.nameAr || item.nameEn;
  return activeSubscriberCount(deps.subscriptions, item.id).pipe(
    switchMap(count => deps.dialog.open(OfferConfirmDialogComponent, {
      width: '460px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: stateChangeDialogData(to, name, count, lang),
    }).afterClosed()),
    map(confirmed => confirmed === true),
  );
}
