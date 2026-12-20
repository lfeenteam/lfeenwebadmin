import { ClientSanctionState, SanctionKey } from './sanction.model';

// TAS-2552 phase 2: everyone who signed in to the client (guest) app at least once.

export type ClientProfileStatus = 'Completed' | 'Incomplete';
export type ClientSanctionFilter = '' | 'active' | 'suspension' | 'ban' | 'none';
export type ClientProfileFilter = '' | 'completed' | 'incomplete';

export interface ClientListItem {
  userId: string;
  fullNameAr: string | null;
  fullNameEn: string | null;
  phoneNumber: string | null;
  email: string | null;
  /** "******5432" — never the full number. */
  identityNumberMasked: string | null;
  profileStatus: ClientProfileStatus;
  createdAtUtc: string;
  sanctionKey: SanctionKey;
  sanctionEndsAtUtc: string | null;
  /** Also a member of a merchant account — their host app isn't affected by a client action. */
  isHostMember: boolean;
  bookingsCount: number;
}

export interface ClientPage {
  items: ClientListItem[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface ClientDetail {
  client: ClientListItem;
  nationality: string | null;
  lastClientActivityUtc: string | null;
  activeClientSessions: number;
  upcomingBookings: number;
  staysInProgress: number;
  completedBookings: number;
  cancelledBookings: number;
  /** BUG-4504: NoShow bookings (already in the list's bookingsCount). Optional until every API returns it. */
  noShowBookings?: number;
  sanctions: ClientSanctionState;
}

export interface ClientListQuery {
  search?: string;
  sanction?: ClientSanctionFilter;
  profile?: ClientProfileFilter;
  pageNumber: number;
  pageSize: number;
}

/** Name in the page language, else the other one, else null. */
export function clientName(c: Pick<ClientListItem, 'fullNameAr' | 'fullNameEn'> | null | undefined, lang: string): string | null {
  if (!c) return null;
  const primary = lang === 'en' ? c.fullNameEn : c.fullNameAr;
  const other = lang === 'en' ? c.fullNameAr : c.fullNameEn;
  return primary?.trim() || other?.trim() || null;
}
