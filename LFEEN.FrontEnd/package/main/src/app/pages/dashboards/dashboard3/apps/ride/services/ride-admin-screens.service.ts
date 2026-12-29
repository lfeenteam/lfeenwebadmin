import { Injectable } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import { RideDispatchMonitor, RidePaymentSettings, RidePlatformPaymentKey } from '../interfaces/ride-admin-screens.model';

/**
 * TAS-3674: two of the four new admin screens (A-015 dispatch monitor, A-021 payment settings) run on
 * this local stand-in for now. The relay paths exist on the test server (api/admin/ride/dispatch-monitor,
 * payment-settings); an HTTP implementation comes once their answers are read. Until then every admin
 * who can open Ride sees those pages and may change them (nothing leaves the browser).
 * A-012 document expiry and A-019 price simulation read the relay since TAS-3728
 * (ride-document-expiry.service.ts, ride-fare-simulation.service.ts).
 */
export const RIDE_ADMIN_SCREENS_LOCAL_DATA = true;

/** The relay paths found on the test server (GET answers 401 without a token, not 404). */
export const RIDE_ADMIN_SCREENS_PATHS = {
  dispatchMonitor: '/api/admin/ride/dispatch-monitor',
  paymentSettings: '/api/admin/ride/payment-settings',
} as const;

export interface RideScreenOption { code: string; nameAr: string; nameEn: string }

/** A failure a page explains in words (a gateway not linked, the last method). */
export class RideScreenError extends Error {
  constructor(readonly code: 'gateway_not_linked' | 'last_method') {
    super(code);
  }
}

export abstract class RideAdminScreensApi {
  abstract zones(): Observable<RideScreenOption[]>;
  abstract categories(): Observable<RideScreenOption[]>;
  abstract dispatchMonitor(): Observable<RideDispatchMonitor>;
  abstract paymentSettings(): Observable<RidePaymentSettings>;
  abstract setPaymentMethod(key: RidePlatformPaymentKey, enabled: boolean): Observable<RidePaymentSettings>;
}

const LOCAL_DELAY_MS = 350;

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

@Injectable()
export class RideAdminScreensLocalService extends RideAdminScreensApi {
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
