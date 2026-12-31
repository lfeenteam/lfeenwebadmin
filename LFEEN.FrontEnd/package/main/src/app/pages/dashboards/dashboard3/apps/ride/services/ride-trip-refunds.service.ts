import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_TRIP_REFUND_FILTERS, RIDE_TRIP_REFUND_REJECTIONS, RIDE_TRIP_REFUND_RULES, RideTripRefund, RideTripRefundAction,
  RideTripRefundApproveBody, RideTripRefundDetail, RideTripRefundFilter, RideTripRefundPage, RideTripRefundRejectBody,
} from '../interfaces/ride-trip-refunds.model';
import { RideTripDetail } from '../interfaces/ride-trips.model';
import { refundNotSent, toRefundDetail, toRefundPage } from '../utils/ride-trip-refunds-normalize';

/**
 * TAS-4090: true = the refunds tab works on local sample data with no request to the admin API (a
 * demo, or while the relay is down). The relay api/admin/ride/trip-refunds is built, so this stays
 * false. The local source follows the same rules and error codes.
 */
export const RIDE_TRIP_REFUNDS_LOCAL_DATA = false;

export interface RideTripRefundQuery {
  status: RideTripRefundFilter;
  /** The number the rider reads (RF-…); sent only when given. */
  number?: string | null;
  pageNumber: number;
  pageSize: number;
}

/** What the refunds tab and one refund's page need, from the relay or from local data. */
export abstract class RideTripRefundsApi {
  abstract list(query: RideTripRefundQuery): Observable<RideTripRefundPage>;
  abstract get(refundId: string): Observable<RideTripRefundDetail>;
  /** take / confirm / send-as-points (no body). Each answers the refund as it is now. */
  abstract act(refundId: string, action: RideTripRefundAction): Observable<RideTripRefundDetail>;
  abstract approve(refundId: string, body: RideTripRefundApproveBody): Observable<RideTripRefundDetail>;
  abstract reject(refundId: string, body: RideTripRefundRejectBody): Observable<RideTripRefundDetail>;
}

/** The admin API relay. Writes are sent once (no retry); ids are URL-encoded. X-Admin-Name is the relay's. */
@Injectable()
export class RideTripRefundsHttpService extends RideTripRefundsApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/trip-refunds`;

  list(q: RideTripRefundQuery): Observable<RideTripRefundPage> {
    let params = new HttpParams()
      .set('status', q.status)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    const number = q.number?.trim();
    if (number) params = params.set('number', number);
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toRefundPage(raw, q)));
  }

  get(refundId: string): Observable<RideTripRefundDetail> {
    return this.http.get<unknown>(this.url(refundId)).pipe(map((raw) => toRefundDetail(raw, refundId)));
  }

  act(refundId: string, action: RideTripRefundAction): Observable<RideTripRefundDetail> {
    return this.http.post<unknown>(`${this.url(refundId)}/${action}`, {}).pipe(map((raw) => toRefundDetail(raw, refundId)));
  }

  approve(refundId: string, body: RideTripRefundApproveBody): Observable<RideTripRefundDetail> {
    return this.http.post<unknown>(`${this.url(refundId)}/approve`, body).pipe(map((raw) => toRefundDetail(raw, refundId)));
  }

  reject(refundId: string, body: RideTripRefundRejectBody): Observable<RideTripRefundDetail> {
    return this.http.post<unknown>(`${this.url(refundId)}/reject`, body).pipe(map((raw) => toRefundDetail(raw, refundId)));
  }

  private url(refundId: string): string {
    return `${this.base}/${encodeURIComponent(refundId)}`;
  }
}

/** Waiting first (oldest on top, as the relay orders them), then the closed ones newest first. */
export function sortTripRefunds(list: RideTripRefund[]): RideTripRefund[] {
  const waiting = (r: RideTripRefund) => r.statusKey === 'requested' || r.statusKey === 'in_review' || r.statusKey === 'awaiting_approval' || refundNotSent(r);
  const t = (s: string | null) => Date.parse(s ?? '') || 0;
  return [...list].sort((a, b) => {
    const d = (waiting(a) ? 0 : 1) - (waiting(b) ? 0 : 1);
    if (d) return d;
    return waiting(a)
      ? t(a.requestedAtUtc) - t(b.requestedAtUtc)
      : t(b.completedAtUtc ?? b.decidedAtUtc ?? b.requestedAtUtc) - t(a.completedAtUtc ?? a.decidedAtUtc ?? a.requestedAtUtc);
  });
}

// ── Local sample data ─────────────────────────────────────────────────────────

const LATENCY_MS = 250;
/** 50 SAR: above it another admin confirms (the guide's example). */
const SUPPORT_LIMIT = 5000;
/** The guide's example: 6 SAR = 120 points. */
const POINTS_PER_HALALA = 0.2;

function fail(status: number, errorCode: string, message: string, data?: Record<string, unknown>): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { success: false, errorCode, message, data } }));
}

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

interface LocalRecord {
  refund: RideTripRefund;
  paidHalalas: number;
  paidBy: 'card' | 'cash';
  decisionNote: string | null;
}

function refund(p: Partial<RideTripRefund> & Pick<RideTripRefund, 'refundId' | 'number' | 'riderName' | 'driverName' | 'requestedHalalas'>): RideTripRefund {
  return {
    tripId: `trip-${p.refundId}`, riderUserId: null, driverUserId: null, statusKey: 'requested', reasonKey: 'longer_route', reasonText: null,
    note: null, approvedHalalas: null, captainHalalas: null, methodKey: null, points: null, failureCode: null, requestedAtUtc: ago(60),
    takenBy: null, takenAtUtc: null, decidedBy: null, decidedAtUtc: null, confirmedBy: null, rejectionKey: null, completedAtUtc: null,
    captainDeductionHalalas: null,
    ...p,
  };
}

/** Local sample source (same rules and error codes as the relay), kept in memory. */
@Injectable()
export class RideTripRefundsLocalService extends RideTripRefundsApi {
  /** Tests and demos: the signed-in admin's name (the relay's X-Admin-Name). */
  adminName = 'Super Admin';

  private records: LocalRecord[] = [
    {
      refund: refund({
        refundId: 'a1f0c2d4-0001-4b6e-9a10-000000000001', number: 'RF-9FC794B6', riderName: 'خالد العتيبي', driverName: 'فهد القحطاني',
        requestedHalalas: 600, reasonKey: 'longer_route', reasonText: 'أخذ الكابتن طريقًا أطول من المعتاد.', requestedAtUtc: ago(26 * 60),
      }),
      paidHalalas: 1850, paidBy: 'cash', decisionNote: null,
    },
    {
      refund: refund({
        refundId: 'a1f0c2d4-0002-4b6e-9a10-000000000002', number: 'RF-2A71C0D3', riderName: 'نورة السبيعي', driverName: 'ماجد الحربي',
        requestedHalalas: 8000, reasonKey: 'overcharged', reasonText: 'الأجرة النهائية أعلى بكثير من التقدير.', requestedAtUtc: ago(9 * 60),
      }),
      paidHalalas: 9200, paidBy: 'card', decisionNote: null,
    },
    {
      refund: refund({
        refundId: 'a1f0c2d4-0003-4b6e-9a10-000000000003', number: 'RF-7B3E11A9', riderName: 'عبدالله الدوسري', driverName: 'سلطان المطيري',
        requestedHalalas: 2300, reasonKey: 'charged_twice', reasonText: 'خُصم المبلغ مرتين من بطاقتي.', requestedAtUtc: ago(5 * 60),
        statusKey: 'in_review', takenBy: 'أحمد الزهراني', takenAtUtc: ago(4 * 60),
      }),
      paidHalalas: 2300, paidBy: 'card', decisionNote: null,
    },
    {
      refund: refund({
        refundId: 'a1f0c2d4-0004-4b6e-9a10-000000000004', number: 'RF-C04D5E62', riderName: 'ريم القرني', driverName: 'تركي العنزي',
        requestedHalalas: 7500, reasonKey: 'trip_not_taken', reasonText: 'أُلغيت الرحلة وخُصم المبلغ كاملًا.', requestedAtUtc: ago(30 * 60),
        statusKey: 'awaiting_approval', takenBy: 'أحمد الزهراني', takenAtUtc: ago(29 * 60), decidedBy: 'أحمد الزهراني', decidedAtUtc: ago(28 * 60),
        approvedHalalas: 7500, captainHalalas: 0, note: 'تأكدتُ من سجل الدفع: الرحلة لم تبدأ.',
      }),
      paidHalalas: 7500, paidBy: 'card', decisionNote: 'تأكدتُ من سجل الدفع: الرحلة لم تبدأ.',
    },
    {
      refund: refund({
        refundId: 'a1f0c2d4-0005-4b6e-9a10-000000000005', number: 'RF-E91F2B07', riderName: 'سعد الغامدي', driverName: 'بندر الشمري',
        requestedHalalas: 2400, reasonKey: 'overcharged', requestedAtUtc: ago(50 * 60), statusKey: 'failed', failureCode: 'card_declined',
        takenBy: 'منى العمري', decidedBy: 'منى العمري', decidedAtUtc: ago(48 * 60), approvedHalalas: 2400, captainHalalas: 0, methodKey: 'card',
      }),
      paidHalalas: 3100, paidBy: 'card', decisionNote: null,
    },
    {
      refund: refund({
        refundId: 'a1f0c2d4-0006-4b6e-9a10-000000000006', number: 'RF-55AA9C10', riderName: 'هيا المالكي', driverName: 'نايف الرشيدي',
        requestedHalalas: 1000, reasonKey: 'longer_route', requestedAtUtc: ago(72 * 60), statusKey: 'refunded', takenBy: 'منى العمري',
        decidedBy: 'منى العمري', decidedAtUtc: ago(70 * 60), completedAtUtc: ago(70 * 60), approvedHalalas: 1000, captainHalalas: 500,
        captainDeductionHalalas: 500, methodKey: 'points', points: 200, note: 'خالف الكابتن المسار المقترح بوضوح.',
      }),
      paidHalalas: 2650, paidBy: 'cash', decisionNote: 'خالف الكابتن المسار المقترح بوضوح.',
    },
    {
      refund: refund({
        refundId: 'a1f0c2d4-0007-4b6e-9a10-000000000007', number: 'RF-0D3B7F44', riderName: 'فيصل البقمي', driverName: 'خالد العمري',
        requestedHalalas: 1500, reasonKey: 'overcharged', requestedAtUtc: ago(96 * 60), statusKey: 'rejected', rejectionKey: 'amount_correct',
        takenBy: 'أحمد الزهراني', decidedBy: 'أحمد الزهراني', decidedAtUtc: ago(94 * 60), note: 'المسار والتسعير مطابقان للتقدير.',
      }),
      paidHalalas: 3300, paidBy: 'card', decisionNote: 'المسار والتسعير مطابقان للتقدير.',
    },
  ];

  list(q: RideTripRefundQuery): Observable<RideTripRefundPage> {
    return this.later(() => {
      if (!RIDE_TRIP_REFUND_FILTERS.includes(q.status)) return fail(400, 'TRIP_REFUND_FILTER_INVALID', 'قيمة الفلتر غير صحيحة.');
      const number = q.number?.trim().toUpperCase() ?? '';
      if (number && number.length < RIDE_TRIP_REFUND_RULES.numberMin) return fail(400, 'TRIP_REFUND_FILTER_INVALID', 'اكتب 4 خانات على الأقل من رقم الطلب.');
      const all = this.records.map((r) => r.refund);
      const keep = (r: RideTripRefund): boolean => {
        switch (q.status) {
          case 'all': return true;
          case 'active': return r.statusKey === 'requested' || r.statusKey === 'in_review';
          case 'failed': return refundNotSent(r);
          case 'approved': return r.statusKey === 'approved' && !refundNotSent(r);
          default: return r.statusKey === q.status;
        }
      };
      const items = sortTripRefunds(all.filter(keep).filter((r) => !number || r.number.toUpperCase().includes(number)));
      const waiting = all.filter((r) => ['requested', 'in_review', 'awaiting_approval'].includes(r.statusKey) || refundNotSent(r));
      const start = (q.pageNumber - 1) * q.pageSize;
      return of({
        items: items.slice(start, start + q.pageSize),
        counts: {
          requested: all.filter((r) => r.statusKey === 'requested').length,
          inReview: all.filter((r) => r.statusKey === 'in_review').length,
          awaitingApproval: all.filter((r) => r.statusKey === 'awaiting_approval').length,
          failed: all.filter(refundNotSent).length,
          oldestRequestedAtUtc: waiting.map((r) => r.requestedAtUtc ?? '').filter(Boolean).sort()[0] ?? null,
        },
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
        totalCount: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / q.pageSize)),
      });
    });
  }

  get(refundId: string): Observable<RideTripRefundDetail> {
    return this.later(() => {
      const r = this.find(refundId);
      return r ? of(this.detail(r)) : fail(404, 'TRIP_REFUND_NOT_FOUND', 'طلب الاسترداد غير موجود.');
    });
  }

  act(refundId: string, action: RideTripRefundAction): Observable<RideTripRefundDetail> {
    return this.later(() => {
      const r = this.find(refundId);
      if (!r) return fail(404, 'TRIP_REFUND_NOT_FOUND', 'طلب الاسترداد غير موجود.');
      const x = r.refund;
      const now = new Date().toISOString();
      if (action === 'take') {
        if (x.statusKey !== 'requested') return fail(409, 'TRIP_REFUND_DECIDED', 'استُلم هذا الطلب أو حُسم من قبل.');
        r.refund = { ...x, statusKey: 'in_review', takenBy: this.adminName, takenAtUtc: now };
      } else if (action === 'confirm') {
        if (x.statusKey !== 'awaiting_approval') return fail(409, 'TRIP_REFUND_DECIDED', 'حُسم هذا الطلب من قبل.');
        if (x.decidedBy === this.adminName) return fail(409, 'TRIP_REFUND_NEEDS_ANOTHER_AGENT', 'يلزم اعتماد موظف غير الذي وافق.');
        r.refund = this.send({ ...x, confirmedBy: this.adminName }, r, now);
      } else {
        if (!(refundNotSent(x) && x.failureCode !== 'no_wallet')) return fail(409, 'TRIP_REFUND_DECIDED', 'لا يمكن إرسال هذا الطلب نقاطًا الآن.');
        const amount = x.approvedHalalas ?? x.requestedHalalas;
        r.refund = { ...x, statusKey: 'refunded', methodKey: 'points', points: Math.round(amount * POINTS_PER_HALALA), failureCode: null, completedAtUtc: now };
      }
      return of(this.detail(r));
    });
  }

  approve(refundId: string, body: RideTripRefundApproveBody): Observable<RideTripRefundDetail> {
    return this.later(() => {
      const r = this.find(refundId);
      if (!r) return fail(404, 'TRIP_REFUND_NOT_FOUND', 'طلب الاسترداد غير موجود.');
      const x = r.refund;
      if (x.statusKey !== 'in_review' || x.takenBy !== this.adminName) return fail(409, 'TRIP_REFUND_DECIDED', 'لا يمكنك الموافقة على هذا الطلب الآن.');
      const max = Math.min(x.requestedHalalas, r.paidHalalas);
      const amount = body.amountHalalas ?? x.requestedHalalas;
      if (amount > max || amount <= 0) return fail(400, 'TRIP_REFUND_AMOUNT_TOO_HIGH', 'المبلغ أكبر من المسموح.', { maxHalalas: max });
      const captain = body.captainHalalas ?? 0;
      if (captain > amount) return fail(400, 'TRIP_REFUND_AMOUNT_TOO_HIGH', 'نصيب الكابتن أكبر من المبلغ.', { maxHalalas: amount });
      const note = body.note?.trim() || null;
      if (captain > 0 && !note) return fail(400, 'TRIP_REFUND_NOTE_REQUIRED', 'اكتب توضيحًا لتحميل الكابتن جزءًا من المبلغ.');
      const now = new Date().toISOString();
      const decided: RideTripRefund = { ...x, approvedHalalas: amount, captainHalalas: captain, decidedBy: this.adminName, decidedAtUtc: now, note: note ?? x.note };
      r.decisionNote = note;
      r.refund = amount > SUPPORT_LIMIT ? { ...decided, statusKey: 'awaiting_approval' } : this.send(decided, r, now);
      return of(this.detail(r));
    });
  }

  reject(refundId: string, body: RideTripRefundRejectBody): Observable<RideTripRefundDetail> {
    return this.later(() => {
      const r = this.find(refundId);
      if (!r) return fail(404, 'TRIP_REFUND_NOT_FOUND', 'طلب الاسترداد غير موجود.');
      if (!this.canReject(r)) return fail(409, 'TRIP_REFUND_DECIDED', 'حُسم هذا الطلب من قبل.');
      if (!RIDE_TRIP_REFUND_REJECTIONS.includes(body.rejectionKey)) return fail(400, 'TRIP_REFUND_REJECTION_INVALID', 'اختر سبب رفض صحيحًا.');
      const note = body.note?.trim() || null;
      r.decisionNote = note;
      r.refund = {
        ...r.refund, statusKey: 'rejected', rejectionKey: body.rejectionKey, decidedBy: this.adminName, decidedAtUtc: new Date().toISOString(),
        note: note ?? r.refund.note, takenBy: r.refund.takenBy ?? this.adminName,
      };
      return of(this.detail(r));
    });
  }

  private send(x: RideTripRefund, r: LocalRecord, now: string): RideTripRefund {
    const amount = x.approvedHalalas ?? x.requestedHalalas;
    const byCard = r.paidBy === 'card';
    return {
      ...x, statusKey: 'refunded', methodKey: byCard ? 'card' : 'points', points: byCard ? null : Math.round(amount * POINTS_PER_HALALA),
      completedAtUtc: now, captainDeductionHalalas: x.captainHalalas || null,
    };
  }

  private canReject(r: LocalRecord): boolean {
    const x = r.refund;
    return x.statusKey === 'requested' || (x.statusKey === 'in_review' && x.takenBy === this.adminName);
  }

  private find(id: string): LocalRecord | undefined {
    return this.records.find((r) => r.refund.refundId === id);
  }

  private detail(r: LocalRecord): RideTripRefundDetail {
    const x = r.refund;
    const refundable = Math.min(x.requestedHalalas, r.paidHalalas);
    const trip: RideTripDetail = {
      trip: {
        tripId: x.tripId, statusKey: 'completed', statusText: null, createdAtUtc: ago(3200), statusChangedAtUtc: ago(3150),
        pickupAddress: 'حي النرجس — طريق الملك سلمان', dropoffAddress: 'مطار الملك خالد الدولي',
        pickup: { latitude: 24.8312, longitude: 46.6603, address: null }, dropoff: { latitude: 24.9578, longitude: 46.6988, address: null },
        categoryKey: 'economy', categoryName: null, fareHalalas: r.paidHalalas, paymentMethod: r.paidBy,
        vehicle: { make: 'تويوتا', model: 'كامري', color: 'أبيض', year: 2022, plateNumber: 'ح ص ر 4821' },
        driverLocation: null, etaSeconds: null,
      },
      rider: { userId: x.riderUserId, driverId: null, name: x.riderName },
      driver: { userId: x.driverUserId, driverId: 'd1', name: x.driverName },
      endReason: null, endedBy: null, canEndForEmergency: false, events: [], offers: [], rating: null, money: null,
    };
    return {
      refund: x,
      decisionNote: r.decisionNote,
      paidHalalas: r.paidHalalas,
      refundableHalalas: refundable,
      wouldReturnBy: r.paidBy === 'card' ? 'card' : 'points',
      supportLimitHalalas: SUPPORT_LIMIT,
      captainMaxHalalas: refundable,
      canTake: x.statusKey === 'requested',
      canDecide: x.statusKey === 'in_review' && x.takenBy === this.adminName,
      canConfirm: x.statusKey === 'awaiting_approval' && x.decidedBy !== this.adminName,
      canReject: this.canReject(r),
      canSendAsPoints: refundNotSent(x) && x.failureCode !== 'no_wallet',
      rejections: RIDE_TRIP_REFUND_REJECTIONS.map((key) => ({ key, label: null })),
      trip,
    };
  }

  private later<T>(fn: () => Observable<T>): Observable<T> {
    return timer(LATENCY_MS).pipe(mergeMap(() => defer(fn)));
  }
}
