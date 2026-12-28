import { Injectable } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import {
  RideDispatchMonitor, RideDocumentExpiry, RideExpiringDocument, RideExpiryBucket, RidePaymentSettings,
  RidePlatformPaymentKey, RidePriceBreakdown, RidePriceSimulation, RidePriceSimulationInput,
} from '../interfaces/ride-admin-screens.model';

/**
 * TAS-3674: the four new admin screens (A-012 document expiry, A-015 dispatch monitor, A-019 price
 * simulation, A-021 payment settings) run on this local stand-in for now. The relay paths exist
 * on the test server (api/admin/ride/document-expiry, dispatch-monitor, pricing-rules/simulate,
 * payment-settings); an HTTP implementation comes once their answers are read. Until then every
 * admin who can open Ride sees the pages and may change them (nothing leaves the browser).
 */
export const RIDE_ADMIN_SCREENS_LOCAL_DATA = true;

/** The relay paths found on the test server (GET answers 401 without a token, not 404). */
export const RIDE_ADMIN_SCREENS_PATHS = {
  documentExpiry: '/api/admin/ride/document-expiry',
  dispatchMonitor: '/api/admin/ride/dispatch-monitor',
  priceSimulation: '/api/admin/ride/pricing-rules/simulate',
  paymentSettings: '/api/admin/ride/payment-settings',
} as const;

export interface RideScreenOption { code: string; nameAr: string; nameEn: string }

/** A failure a page explains in words (the route service, a gateway not linked, the last method). */
export class RideScreenError extends Error {
  constructor(readonly code: 'route_failed' | 'gateway_not_linked' | 'last_method') {
    super(code);
  }
}

export abstract class RideAdminScreensApi {
  abstract zones(): Observable<RideScreenOption[]>;
  abstract categories(): Observable<RideScreenOption[]>;
  abstract dispatchMonitor(): Observable<RideDispatchMonitor>;
  abstract documentExpiry(): Observable<RideDocumentExpiry>;
  /** Sends a renewal reminder to the captains of these documents; answers how many were reminded. */
  abstract remind(documentIds: string[]): Observable<number>;
  abstract simulatePrice(input: RidePriceSimulationInput): Observable<RidePriceSimulation>;
  abstract paymentSettings(): Observable<RidePaymentSettings>;
  abstract setPaymentMethod(key: RidePlatformPaymentKey, enabled: boolean): Observable<RidePaymentSettings>;
}

const LOCAL_DELAY_MS = 350;
const DAY_MS = 86_400_000;
const RIYADH_OFFSET_MS = 3 * 3600_000;

const ZONES: RideScreenOption[] = [
  { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' },
  { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah' },
  { code: 'dammam', nameAr: 'الدمام والخبر', nameEn: 'Dammam & Khobar' },
];

const CATEGORIES: RideScreenOption[] = [
  { code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy' },
  { code: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort' },
  { code: 'xl', nameAr: 'عائلي XL', nameEn: 'Family XL' },
];

/** Riyadh's date `days` from today, as yyyy-mm-dd. */
function riyadhDate(days: number): string {
  return new Date(Date.now() + RIYADH_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from today (Riyadh) to a yyyy-mm-dd date; negative = already past. */
export function daysUntil(isoDate: string): number {
  const today = Date.parse(riyadhDate(0));
  return Math.round((Date.parse(isoDate) - today) / DAY_MS);
}

export function expiryBucket(isoDate: string): RideExpiryBucket | null {
  const d = daysUntil(isoDate);
  if (d < 0) return 'expired';
  if (d <= 7) return 'within7';
  if (d <= 30) return 'within30';
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Rates per version and category; the draft (v9) raises the kilometre in every category. */
const RATES = {
  published: { version: 8, base: 7, perKm: 1.6, perMin: 0.35, minimum: 15, airport: 10 },
  draft: { version: 9, base: 7, perKm: 1.75, perMin: 0.35, minimum: 15, airport: 10 },
} as const;
const CATEGORY_FACTOR: Record<string, number> = { economy: 1, comfort: 1.25, xl: 1.5 };
const COMMISSION_RATE: Record<string, number> = { economy: 0.1, comfort: 0.12, xl: 0.12 };

@Injectable()
export class RideAdminScreensLocalService extends RideAdminScreensApi {
  private docs: RideExpiringDocument[] = [
    { id: 'dx-1', driverId: 'd-1042', driverName: 'ماجد الحربي', zoneCode: 'riyadh', docType: 'driving_license', expiresOn: riyadhDate(-26), lastReminderAtUtc: this.ago(3), blockedForNewRequests: true, renewalPending: false },
    { id: 'dx-2', driverId: 'd-1077', driverName: 'حسن الزهراني', zoneCode: 'jeddah', docType: 'driving_license', expiresOn: riyadhDate(-19), lastReminderAtUtc: this.ago(1), blockedForNewRequests: true, renewalPending: true },
    { id: 'dx-3', driverId: 'd-1103', driverName: 'ليلى المطيري', zoneCode: 'riyadh', docType: 'vehicle_insurance', expiresOn: riyadhDate(-14), lastReminderAtUtc: this.ago(0), blockedForNewRequests: true, renewalPending: false },
    { id: 'dx-4', driverId: 'd-1121', driverName: 'عبدالله العنزي', zoneCode: 'dammam', docType: 'vehicle_registration', expiresOn: riyadhDate(-2), lastReminderAtUtc: null, blockedForNewRequests: true, renewalPending: false },
    { id: 'dx-5', driverId: 'd-1009', driverName: 'خالد العتيبي', zoneCode: 'riyadh', docType: 'vehicle_insurance', expiresOn: riyadhDate(2), lastReminderAtUtc: this.ago(5), blockedForNewRequests: false, renewalPending: true },
    { id: 'dx-6', driverId: 'd-1015', driverName: 'سارة القحطاني', zoneCode: 'riyadh', docType: 'driving_license', expiresOn: riyadhDate(4), lastReminderAtUtc: null, blockedForNewRequests: false, renewalPending: false },
    { id: 'dx-7', driverId: 'd-1088', driverName: 'فهد الشمري', zoneCode: 'jeddah', docType: 'national_id', expiresOn: riyadhDate(6), lastReminderAtUtc: this.ago(2), blockedForNewRequests: false, renewalPending: false },
    { id: 'dx-8', driverId: 'd-1131', driverName: 'نوف العتيبي', zoneCode: 'dammam', docType: 'vehicle_registration', expiresOn: riyadhDate(11), lastReminderAtUtc: null, blockedForNewRequests: false, renewalPending: false },
    { id: 'dx-9', driverId: 'd-1140', driverName: 'سلمان القرني', zoneCode: 'riyadh', docType: 'driving_license', expiresOn: riyadhDate(17), lastReminderAtUtc: null, blockedForNewRequests: false, renewalPending: false },
    { id: 'dx-10', driverId: 'd-1152', driverName: 'ريم الحربي', zoneCode: 'jeddah', docType: 'vehicle_insurance', expiresOn: riyadhDate(24), lastReminderAtUtc: this.ago(7), blockedForNewRequests: false, renewalPending: true },
    { id: 'dx-11', driverId: 'd-1166', driverName: 'تركي الدوسري', zoneCode: 'riyadh', docType: 'vehicle_registration', expiresOn: riyadhDate(29), lastReminderAtUtc: null, blockedForNewRequests: false, renewalPending: false },
  ];

  private payments: RidePaymentSettings = {
    methods: { cash: true, transfer: true, card: true },
    gateway: { name: 'HyperPay', connected: true, mode: 'live', entityIdMasked: '••••••3F2A', lastCheckedAtUtc: new Date(Date.now() - 2 * 60_000).toISOString() },
    updatedAtUtc: '2026-12-14T13:20:00Z',
    updatedBy: 'Super Admin',
  };

  zones(): Observable<RideScreenOption[]> {
    return this.reply(() => ZONES.map((z) => ({ ...z })));
  }

  categories(): Observable<RideScreenOption[]> {
    return this.reply(() => CATEGORIES.map((c) => ({ ...c })));
  }

  dispatchMonitor(): Observable<RideDispatchMonitor> {
    const at = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
    return this.reply(() => ({
      firstOfferAcceptRate: 0.71,
      avgAssignSeconds: 38,
      unassignedToday: 41,
      attempts: [
        { tripRef: 'LF-R-88240', zoneCode: 'riyadh', categoryKey: 'economy', offersSent: 3, waves: 1, outcome: 'accepted_first', seconds: 12, requestedAtUtc: at(1) },
        { tripRef: 'LF-R-88238', zoneCode: 'riyadh', categoryKey: 'comfort', offersSent: 7, waves: 2, outcome: 'accepted_later', seconds: 54, requestedAtUtc: at(3) },
        { tripRef: 'LF-R-88236', zoneCode: 'jeddah', categoryKey: 'economy', offersSent: 6, waves: 3, outcome: 'no_driver', seconds: 180, requestedAtUtc: at(6) },
        { tripRef: 'LF-R-88235', zoneCode: 'dammam', categoryKey: 'xl', offersSent: 2, waves: 1, outcome: 'rider_cancelled', seconds: 26, requestedAtUtc: at(8) },
        { tripRef: 'LF-R-88233', zoneCode: 'riyadh', categoryKey: 'economy', offersSent: 4, waves: 2, outcome: 'accepted_later', seconds: 70, requestedAtUtc: at(11) },
        { tripRef: 'LF-R-88231', zoneCode: 'jeddah', categoryKey: 'economy', offersSent: 2, waves: 1, outcome: 'accepted_first', seconds: 9, requestedAtUtc: at(14) },
      ],
      exclusions: [
        { reason: 'out_of_range', share: 0.42 },
        { reason: 'timeout', share: 0.27 },
        { reason: 'declined', share: 0.18 },
        { reason: 'documents_invalid', share: 0.08 },
        { reason: 'category_mismatch', share: 0.05 },
      ],
      updatedAtUtc: new Date().toISOString(),
    }));
  }

  documentExpiry(): Observable<RideDocumentExpiry> {
    return this.reply(() => {
      const items = this.docs.filter((d) => expiryBucket(d.expiresOn)).map((d) => ({ ...d }));
      const count = (b: RideExpiryBucket) => items.filter((d) => expiryBucket(d.expiresOn) === b).length;
      return {
        counts: { expired: count('expired'), within7: count('within7'), within30: count('within30'), renewalsPending: items.filter((d) => d.renewalPending).length },
        items,
      };
    });
  }

  remind(documentIds: string[]): Observable<number> {
    return this.reply(() => {
      const now = new Date().toISOString();
      let n = 0;
      for (const d of this.docs) if (documentIds.includes(d.id)) { d.lastReminderAtUtc = now; n++; }
      return n;
    });
  }

  simulatePrice(input: RidePriceSimulationInput): Observable<RidePriceSimulation> {
    return this.reply(() => {
      const from = input.from.trim();
      const to = input.to.trim();
      if (!from || !to || from === to) throw new RideScreenError('route_failed');
      // A stable made-up route for the two addresses (the relay asks the route service).
      const seed = [...(from + '→' + to)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
      const distanceKm = round2(1.8 + (seed % 2300) / 100);
      const durationMin = Math.max(4, Math.round(distanceKm * 2.6 + (seed % 7)));
      const airport = /مطار|airport/i.test(from + ' ' + to);
      const breakdown = (r: (typeof RATES)['published' | 'draft']): RidePriceBreakdown => {
        const f = CATEGORY_FACTOR[input.categoryKey] ?? 1;
        const rate = COMMISSION_RATE[input.categoryKey] ?? 0.1;
        const baseFare = round2(r.base * f);
        const distance = round2(distanceKm * r.perKm * f);
        const time = round2(durationMin * r.perMin * f);
        const airportFee = airport ? r.airport : 0;
        const subtotal = baseFare + distance + time + airportFee;
        const minimumTopUp = round2(Math.max(0, r.minimum * f - subtotal));
        const total = round2(subtotal + minimumTopUp);
        return { version: r.version, commissionRate: rate, lines: { baseFare, distance, time, minimumTopUp, airportFee, total, commission: round2(total * rate) } };
      };
      return {
        distanceKm,
        durationMin,
        published: breakdown(RATES.published),
        // The draft is Riyadh's; other zones have none waiting.
        draft: input.zoneCode === 'riyadh' ? breakdown(RATES.draft) : null,
      };
    });
  }

  paymentSettings(): Observable<RidePaymentSettings> {
    return this.reply(() => structuredClone(this.payments));
  }

  setPaymentMethod(key: RidePlatformPaymentKey, enabled: boolean): Observable<RidePaymentSettings> {
    return this.reply(() => {
      if (key === 'card' && enabled && !this.payments.gateway.connected) throw new RideScreenError('gateway_not_linked');
      const next = { ...this.payments.methods, [key]: enabled };
      if (!Object.values(next).some(Boolean)) throw new RideScreenError('last_method');
      this.payments = { ...this.payments, methods: next, updatedAtUtc: new Date().toISOString(), updatedBy: 'Super Admin' };
      return structuredClone(this.payments);
    });
  }

  private ago(days: number): string {
    return new Date(Date.now() - days * DAY_MS - 3 * 3600_000).toISOString();
  }

  private reply<T>(work: () => T): Observable<T> {
    return timer(LOCAL_DELAY_MS).pipe(mergeMap(() => defer(() => {
      try {
        return of(work());
      } catch (err) {
        return throwError(() => err);
      }
    })));
  }
}
