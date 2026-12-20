import { FOOTER_GROUP_KEY, NavItem } from '../../services/sidebar.service';

/** One Lfeen Ride page: its URL segment under /d3/ride and its sidebar icon. */
export interface RidePage {
  slug: string;
  icon: string;
}

interface RideSection {
  /** `top` = above every section with no heading; `system` = the footer section. */
  key: string;
  pages: RidePage[];
}

/**
 * Lfeen Ride's sidebar, as the design draws it. Kept here until the backend sends the
 * Ride entries in /api/auth/sidebar; then this list goes and the payload drives it.
 * Titles: d3.ride.nav.pages.<slug>; section headings: d3.ride.nav.groups.<key>.
 */
const RIDE_SECTIONS: RideSection[] = [
  { key: 'top', pages: [{ slug: 'dashboard', icon: 'chart-bar' }] },
  {
    key: 'operations',
    pages: [
      { slug: 'operations-map', icon: 'map-pin' },
      { slug: 'trips', icon: 'list' },
      { slug: 'dispatch', icon: 'refresh' },
    ],
  },
  {
    key: 'captains',
    pages: [
      { slug: 'approvals', icon: 'user-check' },
      { slug: 'captains', icon: 'user' },
      { slug: 'vehicles', icon: 'car' },
      { slug: 'document-expiry', icon: 'clock-exclamation' },
    ],
  },
  {
    key: 'pricing',
    pages: [
      { slug: 'zones', icon: 'world' },
      { slug: 'pricing', icon: 'percentage' },
      { slug: 'fixed-price', icon: 'tag' },
    ],
  },
  {
    key: 'finance',
    pages: [
      { slug: 'finance', icon: 'report-money' },
      { slug: 'payments', icon: 'credit-card' },
      { slug: 'commissions', icon: 'coin' },
      { slug: 'settlements', icon: 'arrows-exchange' },
      { slug: 'reconciliation', icon: 'file-invoice' },
      { slug: 'financial-reports', icon: 'report' },
    ],
  },
  {
    key: 'support',
    pages: [
      { slug: 'support', icon: 'message' },
      { slug: 'disputes', icon: 'flag' },
      { slug: 'lost-items', icon: 'box' },
      { slug: 'sos', icon: 'shield-exclamation' },
    ],
  },
  {
    key: 'team',
    pages: [
      { slug: 'team', icon: 'users' },
      { slug: 'permissions', icon: 'key' },
      { slug: 'audit-log', icon: 'history' },
    ],
  },
  {
    key: 'system',
    pages: [
      { slug: 'operations-reports', icon: 'activity' },
      { slug: 'system-health', icon: 'heartbeat' },
      { slug: 'settings', icon: 'settings' },
    ],
  },
];

/** Every Ride page, in sidebar order. */
export const RIDE_PAGES: RidePage[] = RIDE_SECTIONS.flatMap((section) => section.pages);

/** The Ride sidebar in the shape the sidebar component renders. `translate` gives section headings. */
export function rideNavItems(translate: (key: string) => string): NavItem[] {
  return RIDE_SECTIONS.flatMap((section, index) => {
    const group =
      section.key === 'top'
        ? null
        : {
            key: section.key === 'system' ? FOOTER_GROUP_KEY : `ride-${section.key}`,
            title: translate(`d3.ride.nav.groups.${section.key}`),
            order: index,
          };
    return section.pages.map<NavItem>((page) => ({
      id: `ride-${page.slug}`,
      key: `ride-${page.slug}`,
      translationKey: `d3.ride.nav.pages.${page.slug}`,
      icon: page.icon,
      link: `/d3/ride/${page.slug}`,
      group,
    }));
  });
}
