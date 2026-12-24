import { PageAccessKey } from 'src/app/guards/page-access';
import { AdminSearchItem, AdminSearchType } from '../interfaces/admin-search.model';
import { normalizeSearchText } from './search-text.util';

/** Router commands under /:lang/d3, plus query params — the same shape notifications use. */
export interface SearchDestination {
  commands: string[];
  queryParams?: Record<string, string>;
}

/**
 * The page guard each type's results open behind. A result is hidden when the admin can't
 * open its page, even if the server sent it, so nothing in the panel leads to "no access".
 * null = no frontend rule (the route has no page guard) — the server's per-type filter decides.
 */
export const SEARCH_TYPE_ACCESS: Record<AdminSearchType, PageAccessKey | null> = {
  accounts: 'accounts',
  clients: 'clients',
  properties: 'buildings',
  units: 'units',
  bookings: 'bookings',
  complaints: 'complaints',
  cancellationRefunds: null,
  contactUsMessages: 'contactUs',
  agreements: null,
  platformOffers: 'platformOffers',
  employees: 'teamManagement',
  settlements: 'settlements',
  discountCodes: 'subscriptions',
  // TAS-3677: Ride's pages have no frontend permission rule yet; the server filters by
  // RideTrips.View / RideDrivers.View.
  rideTrips: null,
  rideDrivers: null,
};

function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function kindOf(item: AdminSearchItem): string {
  return (item.kind ?? '').trim().toLowerCase();
}

/** Whether a discountCodes result is a subscription request rather than a code. */
export function isSubscriptionRequest(item: AdminSearchItem): boolean {
  return kindOf(item) === 'subscriptionrequest' || (!str(item.ids?.codeId) && !!str(item.ids?.requestId));
}

/** Whether a complaints result is a client's ticket (opens in the complaints page's chat). */
export function isClientComplaint(item: AdminSearchItem): boolean {
  const kind = kindOf(item);
  return kind === 'client' || kind === 'customer';
}

/**
 * Where a result opens: the item itself, never just its list. null when the id it needs
 * didn't come back — such a result can't be opened, so the panel leaves it out.
 */
export function searchDestination(type: AdminSearchType, item: AdminSearchItem): SearchDestination | null {
  const ids = item.ids ?? {};
  switch (type) {
    case 'accounts': {
      const id = str(ids.accountId);
      return id ? { commands: ['account-management', 'review', id] } : null;
    }
    case 'clients': {
      const id = str(ids.userId);
      return id ? { commands: ['clients', id] } : null;
    }
    case 'properties': {
      const id = str(ids.buildingId);
      return id ? { commands: ['build-review', id] } : null;
    }
    case 'units': {
      const building = str(ids.buildingId);
      const unit = str(ids.unitId);
      return building && unit ? { commands: ['unit-review', building, unit] } : null;
    }
    case 'bookings': {
      const id = str(ids.bookingId);
      return id ? { commands: ['bookings'], queryParams: { booking: id } } : null;
    }
    case 'complaints': {
      const id = str(ids.complaintId);
      if (!id) return null;
      if (isClientComplaint(item)) {
        return { commands: ['complaints'], queryParams: { openTicket: id, type: 'customer' } };
      }
      if (kindOf(item) === 'employee') return { commands: ['complaints', 'employee', id] };
      return { commands: ['complaints', id], queryParams: { tab: 'hosts' } };
    }
    case 'cancellationRefunds': {
      const number = str(ids.bookingNumber);
      return number ? { commands: ['cancellation-refunds'], queryParams: { bookingNumber: number } } : null;
    }
    case 'contactUsMessages': {
      const id = str(ids.messageId);
      return id ? { commands: ['contact-us'], queryParams: { id } } : null;
    }
    case 'agreements': {
      const id = str(ids.agreementId);
      return id ? { commands: ['agreements', id] } : null;
    }
    case 'platformOffers': {
      const id = str(ids.offerId);
      return id ? { commands: ['platform-offers', id] } : null;
    }
    case 'employees': {
      const id = str(ids.employeeId);
      return id ? { commands: ['team-management'], queryParams: { tab: 'employees', employeeId: id } } : null;
    }
    case 'settlements': {
      const id = str(ids.settlementId);
      return id ? { commands: ['settlements'], queryParams: { settlementId: id } } : null;
    }
    case 'discountCodes': {
      if (isSubscriptionRequest(item)) {
        const id = str(ids.requestId);
        return id ? { commands: ['subscriptions', 'requests'], queryParams: { id } } : null;
      }
      const id = str(ids.codeId);
      return id ? { commands: ['subscriptions', 'discount-codes'], queryParams: { id } } : null;
    }
    case 'rideTrips': {
      // The trips page (still "coming soon") opens the trip from tripId once it is built.
      const id = str(ids.tripId);
      return id ? { commands: ['ride', 'trips'], queryParams: { tripId: id } } : null;
    }
    case 'rideDrivers': {
      const id = str(ids.driverId);
      return id ? { commands: ['ride', 'captains', id] } : null;
    }
    default:
      return null;
  }
}

/** Icon of each type — the same icons the sidebar uses for those pages. */
export const SEARCH_TYPE_ICONS: Record<AdminSearchType | 'pages', string> = {
  pages: 'layout-sidebar',
  accounts: 'building-store',
  clients: 'user-heart',
  properties: 'building-skyscraper',
  units: 'smart-home',
  bookings: 'calendar-time',
  complaints: 'message-exclamation',
  cancellationRefunds: 'receipt-refund',
  contactUsMessages: 'mail',
  agreements: 'file-certificate',
  platformOffers: 'discount',
  employees: 'user-cog',
  settlements: 'receipt-2',
  discountCodes: 'ticket',
  rideTrips: 'car',
  rideDrivers: 'id',
};

/**
 * Whether a result is exactly what was typed — a booking number, a code, a full name —
 * so it can be offered on its own as the "best match" and opened with one Enter.
 */
export function isExactMatch(item: AdminSearchItem, normalizedQuery: string): boolean {
  if (!normalizedQuery) return false;
  const same = (v: unknown) => v !== null && v !== undefined && normalize(String(v)) === normalizedQuery;
  return same(item.title) || same(item.ids?.bookingNumber);
}

function normalize(v: string): string {
  return normalizeSearchText(v);
}
