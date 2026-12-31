import { Injectable, signal, effect, inject } from '@angular/core';
import { EMPTY, Observable, of } from 'rxjs';
import { map, distinctUntilChanged, filter, switchMap, catchError } from 'rxjs/operators';
import { toObservable } from '@angular/core/rxjs-interop';
import { LoginService } from './login/login.service';
import { SidebarGroup, SidebarItem } from '../interfaces/login.model';
import { CoreService } from '../../../../services/core.service';
import { PAGE_FLAGS } from '../../../../config/page-flags';
import { SETTINGS_PERMISSIONS, hasSettingsPermission } from '../interfaces/platform-settings.model';
import { PAGE_ACCESS, canAccessPage, canOpenWalletApprovals, hasPermission } from '../../../../guards/page-access';
import { PlatformScope, RIDE_PLATFORM_LOCAL, platformLanding, platformsEnabled, serverSendsPlatforms } from './platform.service';

export interface NavItem {
  id?: string;
  key?: string;
  title?: string;
  translationKey?: string;
  icon?: string;
  link?: string | null;
  divider?: boolean;
  children?: NavItem[];
  /** The payload's section (TAS-2711); top-level entries only. */
  group?: SidebarGroup | null;
  /** TAS-3677: the platform that shows it (the payload's `platform`; Lfeen when absent). */
  platform?: PlatformScope;
}

/**
 * TAS-3677: Lfeen Ride's payload entries and their pages under /d3/ride. An entry missing
 * here has no page yet and stays hidden, like any unknown key.
 */
const RIDE_ROUTES: Record<string, { link: string; icon: string; translationKey?: string }> = {
  'ride-dashboard':    { link: '/d3/ride/dashboard', icon: 'chart-bar' },
  'ride-trips':        { link: '/d3/ride/trips', icon: 'list' },
  'ride-live-drivers': { link: '/d3/ride/operations-map', icon: 'map-pin' },
  // TAS-4211: sent by the payload (ride-operations, RideTrips.View); hidden when Ride isn't connected.
  'ride-demand-map':   { link: '/d3/ride/demand-map', icon: 'map-2', translationKey: 'd3.ride.nav.pages.demand-map' },
  'ride-drivers':      { link: '/d3/ride/captains', icon: 'user' },
  'ride-zones':        { link: '/d3/ride/zones', icon: 'world' },
  // TAS-3726: added by withRideLaunchFeatures until the payload sends it.
  // Not 'toggle-right': that is Lfeen's own «الميزات» (feature-switches, TAS-2929), shown in the same sidebar.
  'ride-launch-features': { link: '/d3/ride/launch-features', icon: 'rocket' },
  'ride-pricing':      { link: '/d3/ride/pricing', icon: 'percentage' },
  // TAS-3687: added by withRideCommission until the payload sends it; mapped here once it does.
  'ride-commission':   { link: '/d3/ride/pricing/commission', icon: 'receipt-tax' },
  'ride-support':      { link: '/d3/ride/support', icon: 'message' },
  'ride-safety':       { link: '/d3/ride/sos', icon: 'shield-exclamation' },
  // TAS-3724: added by withRideFinance until the payload sends them; mapped here once it does.
  // The payload titles this entry «صندوق لفين رايد المالي», but its page here is the finance overview
  // (A-024); the money box has its own entry (ride-money). So the overview's own name is shown.
  'ride-finance':      { link: '/d3/ride/finance', icon: 'chart-bar', translationKey: 'd3.ride.nav.pages.finance' },
  'ride-financial-reports': { link: '/d3/ride/financial-reports', icon: 'download' },
  // TAS-3709 / TAS-3685: added by withRideMoney / withRideTripFees until the payload sends them.
  'ride-money':        { link: '/d3/ride/money', icon: 'building-bank' },
  'ride-trip-fees':    { link: '/d3/ride/pricing/trip-fees', icon: 'hourglass' },
  // TAS-3725: added by withRidePayments until the payload sends them.
  'ride-payments':       { link: '/d3/ride/payments', icon: 'credit-card', translationKey: 'd3.ride.payments.nav.list' },
  'ride-reconciliation': { link: '/d3/ride/reconciliation', icon: 'scale', translationKey: 'd3.ride.payments.nav.reconciliation' },
  // TAS-3736: added by withRideDriverTerms until the payload sends it.
  'ride-driver-terms': { link: '/d3/ride/captain-terms', icon: 'file-certificate' },
  // TAS-3815: added by withRideRiderTerms until the payload sends it.
  'ride-rider-terms':  { link: '/d3/ride/rider-terms', icon: 'file-text' },
  // TAS-3739: added by withRidePaymentDeclarations until the payload sends it.
  'ride-payment-declarations': { link: '/d3/ride/payment-declarations', icon: 'receipt-2', translationKey: 'd3.ride.nav.pages.payment-declarations' },
  // TAS-3674: added by withRideAdminScreens until the payload sends them.
  'ride-dispatch':         { link: '/d3/ride/dispatch', icon: 'refresh', translationKey: 'd3.ride.nav.pages.dispatch' },
  'ride-document-expiry':  { link: '/d3/ride/document-expiry', icon: 'clock', translationKey: 'd3.ride.nav.pages.document-expiry' },
  'ride-price-simulation': { link: '/d3/ride/pricing/simulation', icon: 'calculator', translationKey: 'd3.ride.nav.pages.price-simulation' },
  'ride-payment-settings': { link: '/d3/ride/payment-settings', icon: 'credit-card', translationKey: 'd3.ride.nav.pages.payment-settings' },
};

/**
 * TAS-3674: the four new admin screens and the entry each one follows (and takes its section and
 * permission from): dispatch after the trips, document expiry after the captains, the price
 * simulation after pricing, payment settings after launch & features.
 */
const RIDE_ADMIN_SCREENS: { key: string; after: string }[] = [
  { key: 'ride-dispatch', after: 'ride-trips' },
  { key: 'ride-document-expiry', after: 'ride-drivers' },
  { key: 'ride-price-simulation', after: 'ride-pricing' },
  { key: 'ride-payment-settings', after: 'ride-launch-features' },
];

/**
 * TAS-3674: adds each new screen right after its anchor entry. Nothing is added without the anchor
 * (the admin can't open that section), or once the payload sends the entry itself.
 */
export function withRideAdminScreens(items: NavItem[]): NavItem[] {
  let out = items;
  for (const { key, after } of RIDE_ADMIN_SCREENS) {
    if (out.some(i => i.key === key)) continue;
    const anchorIndex = out.map(i => i.key === after).lastIndexOf(true);
    if (anchorIndex < 0) continue;
    const anchor = out[anchorIndex];
    const route = RIDE_ROUTES[key];
    const added: NavItem = {
      ...anchor,
      id: anchor.id ? `${anchor.id}:${key}` : undefined,
      key,
      title: '',
      translationKey: route.translationKey,
      icon: route.icon,
      link: route.link,
      children: undefined,
    };
    out = [...out.slice(0, anchorIndex + 1), added, ...out.slice(anchorIndex + 1)];
  }
  return out;
}

/**
 * TAS-3541: Ride pages that work without the server (local data), shown while the sidebar
 * payload has no Ride entries and RIDE_PLATFORM_LOCAL is on. TAS-3518 adds the captains page
 * (it calls the live relay; the API still answers 403 without RideDrivers.View).
 */
const LOCAL_RIDE_ITEMS: NavItem[] = [
  { key: 'ride-drivers', translationKey: 'd3.ride.nav.pages.captains', icon: RIDE_ROUTES['ride-drivers'].icon, link: RIDE_ROUTES['ride-drivers'].link, group: null, platform: 'ride' },
  { key: 'ride-zones', translationKey: 'd3.ride.nav.pages.zones', icon: RIDE_ROUTES['ride-zones'].icon, link: RIDE_ROUTES['ride-zones'].link, group: null, platform: 'ride' },
];

/**
 * TAS-3518: the payload sends captains as one entry (ride-drivers, one permission
 * RideDrivers.View) but the design has two pages: approval requests and captains. Both open
 * the same screen on its own path; the titles come from our translations so the two differ.
 */
export function splitRideDrivers(item: NavItem): NavItem[] {
  return [
    {
      ...item,
      id: item.id ? `${item.id}:approvals` : undefined,
      key: 'ride-drivers-approvals',
      title: '',
      translationKey: 'd3.ride.nav.pages.approvals',
      icon: 'inbox',
      link: '/d3/ride/approvals',
    },
    { ...item, title: '', translationKey: 'd3.ride.nav.pages.captains' },
  ];
}

/**
 * TAS-3545: a captain's support tickets come on GET api/tickets (source=DriverApp), which needs
 * MerchantTickets.View (hosttickets/tickets are older names of it) — not a Ride permission.
 */
export function canReadMerchantTickets(permissions: string[] | null | undefined): boolean {
  const perms = (permissions ?? []).map(p => (p ?? '').toLowerCase());
  return ['merchanttickets', 'hosttickets', 'tickets'].some(m => perms.some(p => p.startsWith(m + '.view')));
}

/**
 * TAS-3545: the design's «دعم لفين رايد» page (/d3/ride/tickets) has no payload entry of its own;
 * it joins the support entry's section, before it, for admins who can read the tickets.
 */
export function withRideTickets(item: NavItem, canReadTickets: boolean): NavItem[] {
  if (!canReadTickets) return [item];
  return [
    {
      ...item,
      id: item.id ? `${item.id}:tickets` : undefined,
      key: 'ride-tickets',
      title: '',
      translationKey: 'd3.ride.nav.pages.tickets',
      icon: 'message-2',
      link: '/d3/ride/tickets',
    },
    item,
  ];
}

/**
 * TAS-3687: the commission page (/d3/ride/pricing/commission) needs RidePricing.View, the pricing
 * entry's own permission, so it joins the pricing entry's section, right after it. Once the payload
 * sends its own entry (ride-commission), nothing is added here.
 */
export function withRideCommission(item: NavItem, payloadHasIt: boolean): NavItem[] {
  if (payloadHasIt) return [item];
  return [
    item,
    {
      ...item,
      id: item.id ? `${item.id}:commission` : undefined,
      key: 'ride-commission',
      title: '',
      translationKey: 'd3.ride.nav.pages.commission',
      icon: RIDE_ROUTES['ride-commission'].icon,
      link: RIDE_ROUTES['ride-commission'].link,
    },
  ];
}

/**
 * TAS-3724: the finance overview and its reports (/d3/ride/finance, /d3/ride/financial-reports) need
 * RideFinance.View, which has no payload entry yet. For an admin who holds it (and sees Ride), they
 * join a «المالية» section right after the pricing entries (commission included), as in the design.
 * An entry the payload already sends is kept as it is; only the missing one is added beside it.
 */
export function withRideFinance(items: NavItem[], canView: boolean, lang: string): NavItem[] {
  const keys = ['ride-finance', 'ride-financial-reports'] as const;
  const missing = keys.filter(k => !items.some(i => i.key === k));
  if (!canView || !missing.length || !items.some(i => i.platform === 'ride')) return items;

  // Beside a finance entry the payload sent; else after commission / pricing; else after the last Ride entry.
  const lastIndex = (pred: (i: NavItem) => boolean) => items.map(pred).lastIndexOf(true);
  const anchorIndex = [
    lastIndex(i => i.key === 'ride-finance' || i.key === 'ride-financial-reports'),
    lastIndex(i => i.key === 'ride-commission'),
    lastIndex(i => i.key === 'ride-pricing'),
    lastIndex(i => i.platform === 'ride'),
  ].find(i => i >= 0)!;
  const anchor = items[anchorIndex];
  const payloadHasOne = missing.length < keys.length;
  const group: SidebarGroup | null = payloadHasOne || !anchor.group
    ? anchor.group ?? null
    : { key: 'ride-finance', title: lang === 'en' ? 'Finance' : 'المالية', order: anchor.group.order + 0.5, platform: 'ride' };

  const added: NavItem[] = missing.map(key => ({
    id: `fallback:${key}`,
    key,
    title: '',
    translationKey: key === 'ride-finance' ? 'd3.ride.nav.pages.finance' : 'd3.ride.nav.pages.financial-reports',
    icon: RIDE_ROUTES[key].icon,
    link: RIDE_ROUTES[key].link,
    group,
    platform: 'ride' as const,
  }));
  return [...items.slice(0, anchorIndex + 1), ...added, ...items.slice(anchorIndex + 1)];
}

/**
 * TAS-3709: «صندوق لفين رايد المالي» (/d3/ride/money) for RideFinance.View holders, right after the
 * finance entries (withRideFinance runs first, so they are there) in their section. An entry the
 * payload already sends under this key is kept as it is.
 */
export function withRideMoney(items: NavItem[], canView: boolean): NavItem[] {
  if (!canView || items.some(i => i.key === 'ride-money') || !items.some(i => i.platform === 'ride')) return items;
  const lastIndex = (pred: (i: NavItem) => boolean) => items.map(pred).lastIndexOf(true);
  const anchorIndex = [
    lastIndex(i => i.key === 'ride-finance' || i.key === 'ride-financial-reports'),
    lastIndex(i => i.key === 'ride-commission' || i.key === 'ride-pricing'),
    lastIndex(i => i.platform === 'ride'),
  ].find(i => i >= 0)!;
  const anchor = items[anchorIndex];
  const added: NavItem = {
    id: 'fallback:ride-money',
    key: 'ride-money',
    title: '',
    translationKey: 'd3.ride.nav.pages.money',
    icon: RIDE_ROUTES['ride-money'].icon,
    link: RIDE_ROUTES['ride-money'].link,
    group: anchor.group ?? null,
    platform: 'ride',
  };
  return [...items.slice(0, anchorIndex + 1), added, ...items.slice(anchorIndex + 1)];
}

/**
 * TAS-3725: «المدفوعات الإلكترونية» (/d3/ride/payments) and «المطابقة اليومية» (/d3/ride/reconciliation) for
 * RideFinance.View holders, right after the money box (withRideMoney runs first) in its section. An entry
 * the payload already sends under its key is kept as it is; only the missing one is added.
 */
export function withRidePayments(items: NavItem[], canView: boolean): NavItem[] {
  const keys = ['ride-payments', 'ride-reconciliation'] as const;
  const missing = keys.filter(k => !items.some(i => i.key === k));
  if (!canView || !missing.length || !items.some(i => i.platform === 'ride')) return items;
  const lastIndex = (pred: (i: NavItem) => boolean) => items.map(pred).lastIndexOf(true);
  const anchorIndex = [
    lastIndex(i => i.key === 'ride-payments' || i.key === 'ride-reconciliation'),
    lastIndex(i => i.key === 'ride-money'),
    lastIndex(i => i.key === 'ride-finance' || i.key === 'ride-financial-reports'),
    lastIndex(i => i.platform === 'ride'),
  ].find(i => i >= 0)!;
  const anchor = items[anchorIndex];
  const added: NavItem[] = missing.map(key => ({
    id: `fallback:${key}`,
    key,
    title: '',
    translationKey: RIDE_ROUTES[key].translationKey,
    icon: RIDE_ROUTES[key].icon,
    link: RIDE_ROUTES[key].link,
    group: anchor.group ?? null,
    platform: 'ride' as const,
  }));
  return [...items.slice(0, anchorIndex + 1), ...added, ...items.slice(anchorIndex + 1)];
}

/**
 * TAS-3739: «إقرارات الدفع» (/d3/ride/payment-declarations) for RideSupport.View holders. It is about
 * money, so it sits after the electronic payments (else the money box / finance entries) in their
 * section; an admin without those finance entries finds it after the support entry, in its section
 * (else after the last Ride entry). Nothing is added once the payload sends its own entry.
 */
export function withRidePaymentDeclarations(items: NavItem[], canView: boolean): NavItem[] {
  const key = 'ride-payment-declarations';
  if (!canView || items.some(i => i.key === key) || !items.some(i => i.platform === 'ride')) return items;
  const lastIndex = (pred: (i: NavItem) => boolean) => items.map(pred).lastIndexOf(true);
  const anchorIndex = [
    lastIndex(i => i.key === 'ride-payments'),
    lastIndex(i => i.key === 'ride-reconciliation'),
    lastIndex(i => i.key === 'ride-money'),
    lastIndex(i => i.key === 'ride-finance' || i.key === 'ride-financial-reports'),
    lastIndex(i => i.key === 'ride-support'),
    lastIndex(i => i.platform === 'ride'),
  ].find(i => i >= 0)!;
  const anchor = items[anchorIndex];
  const added: NavItem = {
    id: `fallback:${key}`,
    key,
    title: '',
    translationKey: RIDE_ROUTES[key].translationKey,
    icon: RIDE_ROUTES[key].icon,
    link: RIDE_ROUTES[key].link,
    group: anchor.group ?? null,
    platform: 'ride',
  };
  return [...items.slice(0, anchorIndex + 1), added, ...items.slice(anchorIndex + 1)];
}

/**
 * TAS-3685: «رسوم الإلغاء والانتظار» (/d3/ride/pricing/trip-fees) needs RidePricing.View, the pricing
 * entry's own permission, so it joins that section after commission (or pricing). Nothing is added
 * once the payload sends its own entry (ride-trip-fees).
 */
export function withRideTripFees(items: NavItem[]): NavItem[] {
  if (items.some(i => i.key === 'ride-trip-fees')) return items;
  const lastIndex = (pred: (i: NavItem) => boolean) => items.map(pred).lastIndexOf(true);
  const anchorIndex = [lastIndex(i => i.key === 'ride-commission'), lastIndex(i => i.key === 'ride-pricing')].find(i => i >= 0);
  if (anchorIndex === undefined) return items;
  const anchor = items[anchorIndex];
  const added: NavItem = {
    ...anchor,
    id: anchor.id ? `${anchor.id}:trip-fees` : undefined,
    key: 'ride-trip-fees',
    title: '',
    translationKey: 'd3.ride.nav.pages.trip-fees',
    icon: RIDE_ROUTES['ride-trip-fees'].icon,
    link: RIDE_ROUTES['ride-trip-fees'].link,
    children: undefined,
  };
  return [...items.slice(0, anchorIndex + 1), added, ...items.slice(anchorIndex + 1)];
}

/**
 * TAS-3726: «إدارة الإطلاق والميزات» (/d3/ride/launch-features) needs RideZones.View, the zones entry's
 * own permission, so it joins that section right after the zones. Nothing is added without a zones
 * entry, or once the payload sends its own (ride-launch-features).
 */
export function withRideLaunchFeatures(items: NavItem[]): NavItem[] {
  if (items.some(i => i.key === 'ride-launch-features')) return items;
  const anchorIndex = items.map(i => i.key === 'ride-zones').lastIndexOf(true);
  if (anchorIndex < 0) return items;
  const anchor = items[anchorIndex];
  const added: NavItem = {
    ...anchor,
    id: anchor.id ? `${anchor.id}:launch-features` : undefined,
    key: 'ride-launch-features',
    title: '',
    translationKey: 'd3.ride.nav.pages.launch-features',
    icon: RIDE_ROUTES['ride-launch-features'].icon,
    link: RIDE_ROUTES['ride-launch-features'].link,
    children: undefined,
  };
  return [...items.slice(0, anchorIndex + 1), added, ...items.slice(anchorIndex + 1)];
}

/**
 * TAS-3736: «شروط خدمة الكابتن» (/d3/ride/captain-terms) needs RideDrivers.View, the captains entry's
 * own permission, so it joins that section right after the captains (ride-drivers, which
 * splitRideDrivers keeps last). Nothing is added without a captains entry, or once the payload
 * sends its own (ride-driver-terms).
 */
export function withRideDriverTerms(items: NavItem[]): NavItem[] {
  if (items.some(i => i.key === 'ride-driver-terms')) return items;
  const anchorIndex = items.map(i => i.key === 'ride-drivers').lastIndexOf(true);
  if (anchorIndex < 0) return items;
  const anchor = items[anchorIndex];
  const added: NavItem = {
    ...anchor,
    id: anchor.id ? `${anchor.id}:terms` : undefined,
    key: 'ride-driver-terms',
    title: '',
    translationKey: 'd3.ride.nav.pages.captain-terms',
    icon: RIDE_ROUTES['ride-driver-terms'].icon,
    link: RIDE_ROUTES['ride-driver-terms'].link,
    children: undefined,
  };
  return [...items.slice(0, anchorIndex + 1), added, ...items.slice(anchorIndex + 1)];
}

/**
 * TAS-3815: «شروط استخدام الراكب» (/d3/ride/rider-terms) needs RideTrips.View, the trips entry's own
 * permission, so it joins that section right after the trips (ride-trips). Nothing is added without
 * a trips entry, or once the payload sends its own (ride-rider-terms).
 */
export function withRideRiderTerms(items: NavItem[]): NavItem[] {
  if (items.some(i => i.key === 'ride-rider-terms')) return items;
  const anchorIndex = items.map(i => i.key === 'ride-trips').lastIndexOf(true);
  if (anchorIndex < 0) return items;
  const anchor = items[anchorIndex];
  const added: NavItem = {
    ...anchor,
    id: anchor.id ? `${anchor.id}:rider-terms` : undefined,
    key: 'ride-rider-terms',
    title: '',
    translationKey: 'd3.ride.nav.pages.rider-terms',
    icon: RIDE_ROUTES['ride-rider-terms'].icon,
    link: RIDE_ROUTES['ride-rider-terms'].link,
    children: undefined,
  };
  return [...items.slice(0, anchorIndex + 1), added, ...items.slice(anchorIndex + 1)];
}

/** The section the sidebar pins to its footer, next to the account card (per the design). */
export const FOOTER_GROUP_KEY = 'system';

/**
 * Pages any of several roles can open but that are no role's own page (BUG-4178): never
 * picked as the landing page while the admin has another page.
 */
const SECONDARY_LINKS = new Set(['/d3/additional-conditions', '/d3/wallet-approvals']);

@Injectable({
  providedIn: 'root'
})
export class SidebarService {
  private loginService = inject(LoginService);
  private coreService = inject(CoreService);

  sidebarItems = signal<NavItem[]>([]);

  constructor() {
    // rebuild whenever the sidebar signal updates (login or refresh)
    effect(() => {
      this.buildNavItems(this.loginService.sidebar());
    });

    // Refetch whenever the page language differs from the stored sidebar's — the server
    // translates the titles. That covers a header toggle and also a page opened straight
    // on another language's URL (e.g. #/en/... after logging in on Arabic), where the URL
    // language is applied before this service exists.
    // switchMap drops a stale response if the language is toggled again mid-request.
    toObservable(this.coreService.getOptionsSignal())
      .pipe(
        map(opts => opts.language),
        distinctUntilChanged(),
        filter(lang => this.loginService.isLoggedIn() && lang !== this.loginService.getSidebarLanguage()),
        switchMap(() => this.loginService.reloadSidebar().pipe(catchError(() => EMPTY)))
      )
      .subscribe();
  }

  private buildNavItems(dynamicSidebar: any[]): void {
    this.sidebarItems.set(this.computeNavItems(dynamicSidebar));
  }

  /**
   * The page an admin lands on after signing in (BUG-2496): the dashboard when they may
   * open it (unchanged default), else the first page of their menu, else the
   * "no permission" page. Computed from the stored session, not from sidebarItems, so it
   * is right straight after login, before the rebuild effect has run.
   */
  landingUrl(lang: string): string {
    // TAS-3677 (ride page flag): the platform picker, or straight into a platform.
    const landing = platformLanding();
    if (landing === 'picker') return `/${lang === 'en' ? 'en' : 'ar'}/d3/platforms`;
    if (landing === 'ride') return this.rideLandingUrl(lang);
    return this.adminLandingUrl(lang);
  }

  /** The Lfeen admin's landing page (the switcher's Lfeen entry); Ride pages never count. */
  adminLandingUrl(lang: string): string {
    const prefix = `/${lang === 'en' ? 'en' : 'ar'}`;
    const sidebar = this.loginService.sidebar();
    if (PAGE_FLAGS['dashboard'] && canAccessPage(PAGE_ACCESS.dashboard, this.loginService.permissions(), sidebar)) {
      return `${prefix}/d3/ceo`;
    }
    const first = this.firstLink(this.computeNavItems(sidebar).filter(i => i.platform !== 'ride'));
    return prefix + (first ?? '/d3/no-access');
  }

  /** Lfeen Ride's landing page: its first page in the admin's menu (normally its dashboard). */
  rideLandingUrl(lang: string): string {
    const prefix = `/${lang === 'en' ? 'en' : 'ar'}`;
    const first = this.findLink(this.computeNavItems(this.loginService.sidebar()).filter(i => i.platform === 'ride'), false);
    return prefix + (first ?? '/d3/ride');
  }

  /**
   * The first page of the menu, skipping the secondary pages (BUG-4178) unless they are
   * the admin's only pages — so a role's own page stays the landing page even when a
   * secondary entry sits alone in a section ranked above it.
   */
  private firstLink(items: NavItem[]): string | null {
    return this.findLink(items, true) ?? this.findLink(items, false);
  }

  private findLink(items: NavItem[], skipSecondary: boolean): string | null {
    for (const item of items) {
      if (item.divider) continue;
      if (item.link && item.link !== '/d3/ceo' && !(skipSecondary && SECONDARY_LINKS.has(item.link))) {
        return item.link;
      }
      const child = item.children?.length ? this.findLink(item.children, skipSecondary) : null;
      if (child) return child;
    }
    return null;
  }

  /**
   * Inserts a fallback entry (BUG-4178): after the first anchor present, joining its
   * section; else at the end of the section the payload uses for it (`groupKey`); else, in
   * a grouped menu, at the end of the last non-footer section — never left without a
   * section, which would put it alone above every section. A flat menu appends it.
   */
  private insertFallback(items: NavItem[], entry: NavItem, anchors: string[], groupKey: string, grouped: boolean): void {
    const at = (index: number) => items.splice(index + 1, 0, { ...entry, group: items[index].group ?? null });

    const anchorIndex = anchors.map(link => items.findIndex(i => i.link === link)).find(i => i >= 0);
    if (anchorIndex !== undefined) return void at(anchorIndex);

    if (grouped) {
      const sectionEnd = items.map(i => i.group?.key).lastIndexOf(groupKey);
      if (sectionEnd >= 0) return void at(sectionEnd);
      const lastSection = items.map(i => !!i.group && i.group.key !== FOOTER_GROUP_KEY).lastIndexOf(true);
      if (lastSection >= 0) return void at(lastSection);
    }

    items.push({ ...entry, group: null });
  }

  private computeNavItems(dynamicSidebar: any[]): NavItem[] {
    let items: NavItem[] = [];

    if (dynamicSidebar?.length) {
      items = this.mapSidebarToNavItems(dynamicSidebar);
    }

    // TAS-3677: Lfeen Ride's entries only while the platforms are on (ride page flag).
    if (!platformsEnabled()) {
      items = items.filter(i => i.platform !== 'ride');
    } else if (RIDE_PLATFORM_LOCAL && !serverSendsPlatforms(dynamicSidebar) && !items.some(i => i.platform === 'ride')) {
      // TAS-3541: an older server's payload has no Ride entries; offer Ride's pages that work
      // on local data, so the platform switcher leads somewhere. A server that tags its
      // entries with platforms (TAS-3677) decides from permissions: nothing is added then.
      items.push(...LOCAL_RIDE_ITEMS.map(i => ({ ...i })));
    }
    items = items.flatMap(i => (i.key === 'ride-drivers' ? splitRideDrivers(i) : [i]));
    // TAS-3736: «شروط خدمة الكابتن» right after the captains (same permission).
    items = withRideDriverTerms(items);
    // TAS-3815: «شروط استخدام الراكب» right after the trips (same permission).
    items = withRideRiderTerms(items);
    // TAS-3726: «إدارة الإطلاق والميزات» right after the zones (same permission).
    items = withRideLaunchFeatures(items);
    // TAS-3674: dispatch, document expiry, price simulation and payment settings after their sections' entries.
    items = withRideAdminScreens(items);
    // TAS-3545: «دعم لفين رايد» (the captains' support tickets) sits before the support entry.
    const canReadTickets = canReadMerchantTickets(this.loginService.permissions());
    items = items.flatMap(i => (i.key === 'ride-support' ? withRideTickets(i, canReadTickets) : [i]));
    // TAS-3687: «العمولة» sits after the pricing entry (same permission).
    const payloadHasCommission = items.some(i => i.key === 'ride-commission');
    items = items.flatMap(i => (i.key === 'ride-pricing' ? withRideCommission(i, payloadHasCommission) : [i]));
    // TAS-3724: «لوحة المالية» and «التقارير المالية» for RideFinance.View holders.
    items = withRideFinance(items, hasPermission(this.loginService.permissions(), 'RideFinance.View'), this.coreService.getLanguage() ?? 'ar');
    // TAS-3685: «رسوم الإلغاء والانتظار» after commission (same permission as pricing).
    items = withRideTripFees(items);
    // TAS-3709: «صندوق لفين رايد المالي» after the finance entries, for RideFinance.View holders.
    items = withRideMoney(items, hasPermission(this.loginService.permissions(), 'RideFinance.View'));
    // TAS-3725: «المدفوعات الإلكترونية» and «المطابقة اليومية» after the money box (same permission).
    items = withRidePayments(items, hasPermission(this.loginService.permissions(), 'RideFinance.View'));
    // TAS-3739: «إقرارات الدفع» after the payments, for RideSupport.View holders (its relay's permission).
    items = withRidePaymentDeclarations(items, hasPermission(this.loginService.permissions(), 'RideSupport.View'));

    // TAS-2711: the payload sorts entries into sections. Without any `group` the list
    // keeps its old flat shape (dividers, Control Center moved to the end).
    const grouped = items.some(i => !!i.group);

    // The additional-conditions and wallet-approvals entries now come in the payload
    // (TAS-2711); these fallbacks only add them for a payload that doesn't send them.
    // A fallback entry joins a section (see insertFallback, BUG-4178).
    // Only for admins who may open it — same rule as its route guard (BUG-2496).
    if (
      PAGE_FLAGS['additional-conditions']
      && canAccessPage(PAGE_ACCESS.additionalConditions, this.loginService.permissions(), dynamicSidebar)
      && !items.find(i => i.link === '/d3/additional-conditions')
    ) {
      // The payload puts it in the properties section, after Units.
      this.insertFallback(items, {
        key: 'additional-conditions',
        translationKey: 'd3.sidebar.additionalConditions',
        icon: 'list-check',
        link: '/d3/additional-conditions',
        platform: 'lfeen'
      }, ['/d3/units', '/d3/buildings', '/d3/account-management'], 'properties', grouped);
    }

    // Wallet approvals: shown only to admins who can open it — same rule as its route
    // guard (BUG-3104). Placed after Settlements, the other money-movement page; the
    // payload puts it in the finance section.
    if (
      PAGE_FLAGS['wallet-approvals']
      && canOpenWalletApprovals(this.loginService.permissions())
      && !items.find(i => i.link === '/d3/wallet-approvals')
    ) {
      this.insertFallback(items, {
        key: 'wallet-approvals',
        translationKey: 'd3.sidebar.walletApprovals',
        icon: 'shield-check',
        link: '/d3/wallet-approvals',
        platform: 'lfeen'
      }, ['/d3/settlements'], 'finance', grouped);
    }

    // Complaints (BUG-4242): the payload sends it to holders of any tickets permission; this
    // fallback only covers a payload that still ties it to Complaints.View alone, so a
    // tickets-only role isn't left with an empty menu. Same rule as its route guard.
    if (
      PAGE_FLAGS['complaints'] !== false
      && canAccessPage(PAGE_ACCESS.complaints, this.loginService.permissions(), dynamicSidebar)
      && !items.find(i => i.link === '/d3/complaints')
    ) {
      this.insertFallback(items, {
        key: 'complaints',
        translationKey: 'd3.sidebar.complaints',
        icon: 'message-exclamation',
        link: '/d3/complaints',
        platform: 'lfeen'
      }, ['/d3/contact-us', '/d3/client-faq', '/d3/bookings'], 'support', grouped);
    }

    // TAS-3900: data integration — until the payload sends these entries, holders of the permission get them after
    // the accounts entry. Same rule as the route guards; off wherever the page flag is off (production for now).
    if (
      PAGE_FLAGS['data-migration-requests']
      && canAccessPage(PAGE_ACCESS.dataMigrations, this.loginService.permissions(), dynamicSidebar)
      && !items.find(i => i.link === '/d3/data-migration-requests')
    ) {
      this.insertFallback(items, {
        key: 'data-migration-requests',
        translationKey: 'd3.sidebar.dataMigrationRequests',
        icon: 'file-import',
        link: '/d3/data-migration-requests',
        platform: 'lfeen'
      }, ['/d3/account-management'], 'accounts', grouped);
    }
    if (
      PAGE_FLAGS['data-import-profiles']
      && canAccessPage(PAGE_ACCESS.dataImportProfiles, this.loginService.permissions(), dynamicSidebar)
      && !items.find(i => i.link === '/d3/data-import-profiles')
    ) {
      this.insertFallback(items, {
        key: 'data-import-profiles',
        translationKey: 'd3.sidebar.dataImportProfiles',
        icon: 'columns-3',
        link: '/d3/data-import-profiles',
        platform: 'lfeen'
      }, ['/d3/data-migration-requests', '/d3/account-management'], 'accounts', grouped);
    }

    // Settings isn't in the payload; it's a frontend-only page, shown only with Settings.View.
    const canViewSettings = hasSettingsPermission(this.loginService, SETTINGS_PERMISSIONS.view);
    items = items.filter(i => i.link !== '/d3/settings' || canViewSettings);
    const addSettings = PAGE_FLAGS['settings'] && canViewSettings && !items.find(i => i.link === '/d3/settings');
    // Settings.* is a team-and-oversight permission: shown on every platform (TAS-3677).
    const settingsItem: NavItem = { key: 'settings', translationKey: 'd3.sidebar.settings', icon: 'settings', link: '/d3/settings', platform: 'shared' };

    if (grouped) {
      // Settings sits in the footer section with Control Center, as in the design. The
      // section's own title isn't shown there, so a placeholder group is enough when the
      // admin has no page of that section.
      if (addSettings) {
        const footerGroup = items.find(i => i.group?.key === FOOTER_GROUP_KEY)?.group
          ?? { key: FOOTER_GROUP_KEY, title: '', order: Number.MAX_SAFE_INTEGER };
        items.push({ ...settingsItem, group: footerGroup });
      }
      // Into on-screen order (the item `order` only ranks within its section): ungrouped
      // first, then the sections by group.order, the footer section last. The sort is
      // stable, so each section keeps its own order — and the landing page picked from
      // this list is the first one the admin sees.
      const rank = (i: NavItem) =>
        !i.group ? -Infinity : i.group.key === FOOTER_GROUP_KEY ? Infinity : i.group.order;
      return items.sort((a, b) => rank(a) - rank(b) || 0);
    }

    // Flat payload: Control Center and Settings form the last group, so Control Center is
    // moved to the end, below a divider.
    const controlCenterIndex = items.findIndex(i => i.link === '/d3/control-center');
    const controlCenter = controlCenterIndex >= 0 ? items.splice(controlCenterIndex, 1)[0] : null;
    if (controlCenter) {
      items.push({ divider: true }, controlCenter);
    }
    if (addSettings) {
      if (!controlCenter) items.push({ divider: true });
      items.push(settingsItem);
    }

    return items;
  }

  getSidebarItems(): Observable<NavItem[]> {
    return of(this.sidebarItems());
  }

  private mapSidebarToNavItems(items: SidebarItem[], parentPlatform?: PlatformScope): NavItem[] {
    const iconMap: { [key: string]: string } = {
      'dashboard':        'layout-dashboard',
      'departments':      'building-skyscraper',
      'departments-all':  'list',
      'department-it':    'code',
      'department-cs':    'headset',
      'department-ops':   'briefcase',
      'users-management': 'users',
      'admin-users':      'user-cog',
      'roles':            'shield-check',
      'operation-audits': 'history',
      'units':            'smart-home',
      'properties':       'building-skyscraper',
      'accounts':         'users',
      'merchant-sanctions': 'gavel',
      'clients':          'user-heart',
      'bookings':         'calendar-time',
      'complaints':       'message-exclamation',
      'client-faq':       'help-circle',
      'service-faq':      'tool',
      'contact-us':       'mail',
      'contactus':        'mail',
      'contact_us':       'mail',
      'control-center':   'layout-grid',
      'settlements':      'receipt-2',
      'wallet-approvals': 'shield-check',
      'ban-refunds':      'receipt-refund',
      'cancellation-refunds': 'receipt-refund',
      'agreements':       'file-certificate',
      'platform-offers':  'discount',
      'call-scripts':     'phone-call',
      'additional-conditions': 'list-check',
      'esim':             'device-sim',
      'subscriptions':    'credit-card',
      'demo-accounts':    'flask',
      'connectivity-partners': 'plug-connected',
      'search-demand':    'map-search',
      'monitoring':       'activity-heartbeat',
      'feature-switches': 'toggle-right',
      'lfeen-payments':   'building-bank',
      'data-migration-requests': 'file-import',
      'data-import-profiles': 'columns-3'
    };

    const exactRouteMap: { [key: string]: string } = {
      'dashboard':       '/d3/ceo',
      'departments-all': '/d3/team-management',
      'admin-users':     '/d3/team-management?tab=employees',
      'settings':        '/d3/settings',
      'units':           '/d3/units',
      'properties':      '/d3/buildings',
      'accounts':        '/d3/account-management',
      // TAS-2552 (the payload's own routes are /admin/merchant-sanctions and /admin/clients).
      'merchant-sanctions': '/d3/merchant-sanctions',
      'clients':         '/d3/clients',
      'bookings':        '/d3/bookings',
      'complaints':      '/d3/complaints',
      'client-faq':      '/d3/client-faq',
      // The worker app FAQ is a tab of the FAQ page; only used if the payload ever sends this key.
      'service-faq':     '/d3/client-faq?tab=service',
      'contact-us':      '/d3/contact-us',
      'contactus':       '/d3/contact-us',
      'contact_us':      '/d3/contact-us',
      'roles':           '/d3/roles',
      // Sent only to admins holding AppRuntime.View (the payload's own route is /admin/control-center).
      'control-center':  '/d3/control-center',
      'settlements':     '/d3/settlements',
      // TAS-2711: now a payload entry, tied to Wallet.Adjust like its route guard.
      'wallet-approvals': '/d3/wallet-approvals',
      'ban-refunds':     '/d3/ban-refunds',
      // Sent only to admins holding CancellationRefunds.View (the payload's own route is /admin/cancellation-refunds).
      'cancellation-refunds': '/d3/cancellation-refunds',
      // Sent only to admins holding Agreements.View (the payload's own route is /admin/agreements).
      'agreements':      '/d3/agreements',
      'platform-offers': '/d3/platform-offers',
      'call-scripts':    '/d3/call-scripts',
      'esim':            '/d3/esim',
      'additional-conditions': '/d3/additional-conditions',
      // Sent only to admins holding DemoAccounts.View (the payload's own route is /admin/demo-accounts).
      'demo-accounts':   '/d3/demo-accounts',
      // Sent only to admins holding ConnectivityPartners.View — its four screens are tabs of one page.
      'connectivity-partners': '/d3/connectivity-partners',
      // Sent only to admins holding SearchDemand.View (the payload's own route is /admin/search-demand).
      'search-demand':   '/d3/search-demand',
      // Sent only while Monitoring:Enabled is on, to admins holding Monitoring.View
      // (the payload's own route is /admin/monitoring).
      'monitoring':      '/d3/monitoring',
      // TAS-2929: sent only to admins holding FeatureSwitches.View
      // (the payload's own route is /admin/feature-switches).
      'feature-switches': '/d3/feature-switches',
      // TAS-3900: sent to admins holding DataMigrations.View / DataImportProfiles.View.
      'data-migration-requests': '/d3/data-migration-requests',
      'data-import-profiles': '/d3/data-import-profiles'
    };

    // Labels come from the payload's title; these keys are only the fallback for an
    // item that arrives without one.
    const fallbackTranslationMap: { [key: string]: string } = {
      'dashboard':       'd3.sidebar.dashboard',
      'client-faq':      'd3.sidebar.faq',
      'service-faq':     'd3.sidebar.serviceFaq',
      'complaints':      'd3.sidebar.complaints',
      'bookings':        'd3.sidebar.bookings',
      'accounts':        'd3.sidebar.accountManagement',
      'merchant-sanctions': 'd3.sidebar.merchantSanctions',
      'clients':         'd3.sidebar.clients',
      'properties':      'd3.sidebar.buildings',
      'units':           'd3.sidebar.units',
      'control-center':  'd3.sidebar.controlCenter',
      'settlements':     'd3.sidebar.settlements',
      'wallet-approvals': 'd3.sidebar.walletApprovals',
      'ban-refunds':     'd3.sidebar.banRefunds',
      'cancellation-refunds': 'd3.sidebar.cancellationRefunds',
      'agreements':      'd3.sidebar.agreements',
      'contact-us':     'd3.sidebar.contactUs',
      'platform-offers': 'd3.sidebar.platformOffers',
      'call-scripts':    'd3.sidebar.callScripts',
      'additional-conditions': 'd3.sidebar.additionalConditions',
      'esim':            'd3.sidebar.esim',
      'subscriptions':   'd3.sidebar.subscriptions',
      'demo-accounts':   'd3.sidebar.demoAccounts',
      'connectivity-partners': 'd3.sidebar.connectivityPartners',
      'search-demand':   'd3.sidebar.searchDemand',
      'monitoring':      'd3.sidebar.monitoring',
      'feature-switches': 'd3.sidebar.featureSwitches',
      'lfeen-payments':   'd3.sidebar.lfeenPayments',
      'data-migration-requests': 'd3.sidebar.dataMigrationRequests',
      'data-import-profiles': 'd3.sidebar.dataImportProfiles'
    };

    // The payload's titles for these arrive mis-cased ("Esim", "Client Faq"), so the
    // frontend translation is used instead (TAS-1816).
    // TAS-3900: the data integration entries show their pages' own titles (the payload sends «ربط أعمدة تكامل
    // البيانات» / "Data Migration Requests"), so the menu and the page say the same.
    const localTitleKeys = new Set(['esim', 'client-faq', 'data-migration-requests', 'data-import-profiles']);
    const titleFor = (item: SidebarItem): string =>
      localTitleKeys.has(item.key) ? '' : item.title || '';

    // The payload sends Subscriptions as a single entry; its pages are a frontend group.
    // Order follows the design: settings, management, requests, discount codes, log.
    const subscriptionChildren = (): NavItem[] => [
      { translationKey: 'd3.sidebar.subscriptionSettings', icon: 'adjustments', link: '/d3/subscriptions/settings' },
      ...(PAGE_FLAGS['subscriptions-management']
        ? [{ translationKey: 'd3.sidebar.subscriptionManagement', icon: 'list-details', link: '/d3/subscriptions/management' }]
        : []),
      { translationKey: 'd3.sidebar.subscriptionRequests', icon: 'file-invoice', link: '/d3/subscriptions/requests' },
      { translationKey: 'd3.sidebar.discountCodes', icon: 'discount', link: '/d3/subscriptions/discount-codes' },
      { translationKey: 'd3.sidebar.subscriptionLog', icon: 'history', link: '/d3/subscriptions/log' },
    ];

    // TAS-3055: the payload sends Lfeen Payments as one entry (only while LfeenPayments:Enabled
    // is on); its screens are a frontend group. Payments / refunds / events: contract v2 (TAS-3053).
    const lfeenPaymentsChildren = (): NavItem[] => [
      { translationKey: 'd3.lfeenPayments.nav.merchants', icon: 'building-store', link: '/d3/lfeen-payments/merchants' },
      { translationKey: 'd3.lfeenPayments.nav.clients', icon: 'plug-connected', link: '/d3/lfeen-payments/clients' },
      { translationKey: 'd3.lfeenPayments.nav.payments', icon: 'receipt-2', link: '/d3/lfeen-payments/payments' },
      { translationKey: 'd3.lfeenPayments.nav.refunds', icon: 'receipt-refund', link: '/d3/lfeen-payments/refunds' },
      { translationKey: 'd3.lfeenPayments.nav.events', icon: 'send', link: '/d3/lfeen-payments/events' },
      { translationKey: 'd3.lfeenPayments.nav.returnDomains', icon: 'world-www', link: '/d3/lfeen-payments/return-domains' },
      { translationKey: 'd3.lfeenPayments.nav.reconciliation', icon: 'scale', link: '/d3/lfeen-payments/reconciliation' },
    ];

    // Driven by page-flags.ts: a page with its flag set to false is hidden from
    // the sidebar here, and (where a route exists) blocked by page-flag.guard.ts.
    const hiddenKeys = new Set(
      Object.entries(PAGE_FLAGS)
        .filter(([, enabled]) => !enabled)
        .map(([key]) => key)
    );

    return items
      .filter(item => !hiddenKeys.has(item.key))
      .sort((a, b) => a.order - b.order)
      .map((item): NavItem | null => {
        // TAS-3677: the payload's platform; children take their parent's; Lfeen when absent.
        const platform: PlatformScope = item.platform ?? parentPlatform ?? 'lfeen';

        if (RIDE_ROUTES[item.key]) {
          const fixedName = RIDE_ROUTES[item.key].translationKey;
          return {
            id: item.id,
            key: item.key,
            // A page whose name the admin owns shows that name, not the payload's title.
            title: fixedName ? '' : item.title || '',
            ...(fixedName ? { translationKey: fixedName } : {}),
            icon: RIDE_ROUTES[item.key].icon,
            link: RIDE_ROUTES[item.key].link,
            group: item.group ?? null,
            platform: 'ride'
          };
        }

        if (item.key === 'subscriptions') {
          return {
            id: item.id,
            key: item.key,
            title: titleFor(item),
            translationKey: fallbackTranslationMap[item.key],
            icon: iconMap[item.key],
            link: null,
            children: subscriptionChildren(),
            group: item.group ?? null,
            platform
          };
        }

        if (item.key === 'lfeen-payments') {
          return {
            id: item.id,
            key: item.key,
            title: titleFor(item),
            translationKey: fallbackTranslationMap[item.key],
            icon: iconMap[item.key],
            link: null,
            children: lfeenPaymentsChildren(),
            group: item.group ?? null,
            platform
          };
        }

        let link: string | null = null;
        if (exactRouteMap[item.key]) {
          link = exactRouteMap[item.key];
        } else if (/audit|^logs?$|(operation|ops|activity)s?[-_]?logs?/i.test(item.key ?? '')) {
          // The operations log lives as a tab inside team management.
          link = '/d3/team-management?tab=logs';
        } else if (item.key?.startsWith('department-')) {
          // Individual department links (e.g. department-it/cs/ops) go to that
          // department's page — not the disabled permissions module below.
          link = `/d3/team-management/${item.entityId ?? item.id}`;
        }

        const children = item.children?.length ? this.mapSidebarToNavItems(item.children, platform) : undefined;

        // A key with no known page (and no children to open) would be a dead link — hide it
        // until it's added to exactRouteMap above.
        if (!link && !children?.length) return null;

        return {
          id: item.id,
          key: item.key,
          title: titleFor(item),
          translationKey: fallbackTranslationMap[item.key],
          icon: iconMap[item.key] || 'point',
          link,
          children,
          group: item.group ?? null,
          platform
        };
      })
      .filter((item): item is NavItem => item !== null);
  }
}
