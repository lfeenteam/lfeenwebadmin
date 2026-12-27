import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_RATING_DISPUTE_FILTERS, RIDE_RATING_DISPUTE_RULES, RideRatingDecision, RideRatingDispute, RideRatingDisputeDetail,
  RideRatingDisputeFilter, RideRatingDisputePage,
} from '../interfaces/ride-rating-disputes.model';
import { RideTripDetail } from '../interfaces/ride-trips.model';
import { toDisputeDetail, toDisputePage } from '../utils/ride-rating-disputes-normalize';

/**
 * TAS-3679: true = the rating-disputes tab works on local sample data with no request to the admin
 * API (a demo, or while the relay is down). The relay api/admin/ride/rating-disputes is built
 * (TAS-3676), so this stays false. The local source follows the same rules and error codes.
 */
export const RIDE_RATING_DISPUTES_LOCAL_DATA = false;

export interface RideRatingDisputeQuery {
  status: RideRatingDisputeFilter;
  pageNumber: number;
  pageSize: number;
}

/** What the rating-disputes tab and one dispute's page need, from the relay or from local data. */
export abstract class RideRatingDisputesApi {
  abstract list(query: RideRatingDisputeQuery): Observable<RideRatingDisputePage>;
  abstract get(disputeId: string): Observable<RideRatingDisputeDetail>;
  /** Accepts (the rating stops counting) or refuses, with a required internal note. */
  abstract decide(disputeId: string, decision: RideRatingDecision, note: string): Observable<void>;
}

/** The admin API relay. Writes are sent once (no retry); ids are URL-encoded. */
@Injectable()
export class RideRatingDisputesHttpService extends RideRatingDisputesApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/rating-disputes`;

  list(q: RideRatingDisputeQuery): Observable<RideRatingDisputePage> {
    const params = new HttpParams()
      .set('status', q.status)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toDisputePage(raw, q)));
  }

  get(disputeId: string): Observable<RideRatingDisputeDetail> {
    return this.http.get<unknown>(`${this.base}/${encodeURIComponent(disputeId)}`).pipe(map((raw) => toDisputeDetail(raw, disputeId)));
  }

  decide(disputeId: string, decision: RideRatingDecision, note: string): Observable<void> {
    return this.http
      .post<unknown>(`${this.base}/${encodeURIComponent(disputeId)}/${decision}`, { note })
      .pipe(map(() => undefined));
  }
}

/** The guide's order: open first (oldest waiting on top), then the decided ones newest first. */
export function sortRatingDisputes(list: RideRatingDispute[]): RideRatingDispute[] {
  const t = (s: string | null) => Date.parse(s ?? '') || 0;
  return [...list].sort((a, b) => {
    const d = (a.statusKey === 'open' ? 0 : 1) - (b.statusKey === 'open' ? 0 : 1);
    if (d) return d;
    return a.statusKey === 'open'
      ? t(a.openedAtUtc) - t(b.openedAtUtc)
      : t(b.decidedAtUtc ?? b.openedAtUtc) - t(a.decidedAtUtc ?? a.openedAtUtc);
  });
}

// ── Local sample data ─────────────────────────────────────────────────────────

const LATENCY_MS = 250;

/** Like the relay: { success: false, errorCode, message } with the message in words. */
function fail(status: number, errorCode: string, message: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { success: false, errorCode, message } }));
}

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** TAS-3904 (BUG-4889): the rider may rate up to 7 days after the trip ends; refusing waits for it. */
const RATING_WINDOW_MIN = 7 * 24 * 60;
const DAY_MIN = 24 * 60;

interface LocalRecord {
  dispute: RideRatingDispute;
  decisionNote: string | null;
  rider: string;
  tags: string[];
  comment: string | null;
  excludedAtUtc: string | null;
}

/** `endedMinAgo`: when the trip ended, which sets refusableFromUtc (end + 7 days). */
function dispute(
  p: Partial<RideRatingDispute> & Pick<RideRatingDispute, 'disputeId' | 'tripId' | 'driverName' | 'reasonKey' | 'note'>,
  endedMinAgo = 3150,
): RideRatingDispute {
  return {
    driverUserId: null, reasonText: null, statusKey: 'open', statusText: null, openedAtUtc: ago(60),
    decidedAtUtc: null, decidedBy: null, ratingStars: null, ratingExclusionKey: null,
    refusableFromUtc: ago(endedMinAgo - RATING_WINDOW_MIN), awaitingRating: false,
    ...p,
  };
}

/** Refusing is allowed once the rider's rating window ended. */
function refusable(d: RideRatingDispute): boolean {
  return !d.refusableFromUtc || Date.now() >= Date.parse(d.refusableFromUtc);
}

/** Local sample source (same rules and error codes as the relay), kept in memory. */
@Injectable()
export class RideRatingDisputesLocalService extends RideRatingDisputesApi {
  private records: LocalRecord[] = [
    {
      dispute: dispute({
        disputeId: '9c1e4a02-6b1d-4c2e-8f10-aa11bb22cc01', tripId: '2149270e-8c1d-4f3a-b2a1-7d9e0c4b1a22', driverName: 'خالد الزهراني',
        reasonKey: 'rider_behavior', note: 'الراكبة كانت عصبية من بداية الرحلة، وطلبت تغيير الوجهة مرتين.', openedAtUtc: ago(2950), ratingStars: 1,
      }),
      decisionNote: null, rider: 'سارة المطيري', tags: ['rude', 'long_route'], comment: 'الكابتن لم يلتزم بالطريق.', excludedAtUtc: null,
    },
    // Rated, the rating window over: accepting and refusing.
    {
      dispute: dispute({
        disputeId: '7b3d1f55-2c3d-4e4f-8a21-bb22cc33dd02', tripId: '21a07b11-3e2f-4a5b-9c8d-1f2e3d4c5b6a', driverName: 'فهد الشمري',
        reasonKey: 'outside_my_control', note: 'زحمة شديدة على طريق الملك فهد بسبب حادث.', openedAtUtc: ago(610), ratingStars: 2,
      }, 8 * DAY_MIN),
      decisionNote: null, rider: 'عبدالله القحطاني', tags: ['late'], comment: null, excludedAtUtc: null,
    },
    // Not rated, the rating window over: refusing only.
    {
      dispute: dispute({
        disputeId: 'a40c8e19-3d4e-4f50-9b32-cc33dd44ee03', tripId: '2148f3a0-4f5e-4d6c-8b7a-2e3f4a5b6c7d', driverName: 'ماجد الدوسري',
        reasonKey: 'other', note: 'متوسطي انخفض بعد هذه الرحلة، مع أنها كانت هادئة.', openedAtUtc: ago(95),
      }, 9 * DAY_MIN),
      decisionNote: null, rider: 'لمى الغامدي', tags: [], comment: null, excludedAtUtc: null,
    },
    // TAS-3904: not rated, the rider can still rate: no decision now (awaiting the rider's rating).
    {
      dispute: dispute({
        disputeId: '3f7b9d26-7182-4394-8f76-a07711880007', tripId: '2150d4b7-8d9e-4fa0-9b2c-6d7e8f901234', driverName: 'نايف القرني',
        reasonKey: 'rider_behavior', note: 'الراكب طلب التوقف في مكان ممنوع، ورفضت.', openedAtUtc: ago(30),
      }, 2 * DAY_MIN),
      decisionNote: null, rider: 'نواف البقمي', tags: [], comment: null, excludedAtUtc: null,
    },
    {
      dispute: dispute({
        disputeId: 'e2f6c730-4e5f-4061-8c43-dd44ee55ff04', tripId: '2146a1e4-5a6b-4c7d-9e8f-3a4b5c6d7e8f', driverName: 'تركي السبيعي',
        reasonKey: 'rider_behavior', note: 'دخّن الراكب داخل السيارة رغم التنبيه.', openedAtUtc: ago(40), ratingStars: 1, ratingExclusionKey: 'harsh_rater',
      }),
      decisionNote: null, rider: 'يوسف العنزي', tags: ['dirty_car'], comment: 'رائحة السيارة سيئة.', excludedAtUtc: ago(1400),
    },
    {
      dispute: dispute({
        disputeId: '5d9a2b81-5f60-4172-9d54-ee55ff660005', tripId: '2145b2f5-6b7c-4d8e-9f0a-4b5c6d7e8f90', driverName: 'بدر الحارثي',
        reasonKey: 'app_issue', note: 'التطبيق أظهر للراكبة وجهة مختلفة عن التي أدخلتها.', openedAtUtc: ago(5200), ratingStars: 2,
        ratingExclusionKey: 'dispute', statusKey: 'accepted', decidedAtUtc: ago(4900), decidedBy: 'منى العمري',
      }),
      decisionNote: 'ثبت من سجل الرحلة أن الوجهة تغيّرت بسبب خلل في التطبيق.', rider: 'هند الشهري', tags: ['long_route'], comment: 'أخذ طريقًا طويلًا.', excludedAtUtc: ago(4900),
    },
    {
      dispute: dispute({
        disputeId: 'c81f0d64-6071-4283-8e65-ff6600770006', tripId: '2144c3a6-7c8d-4e9f-8a1b-5c6d7e8f9012', driverName: 'سالم العامري',
        reasonKey: 'rider_behavior', note: 'أظن أن الراكبة قيّمتني تقييمًا منخفضًا.', openedAtUtc: ago(7300), ratingStars: 5,
        statusKey: 'refused', decidedAtUtc: ago(7000), decidedBy: 'منى العمري',
      }, 18 * DAY_MIN),
      decisionNote: 'التقييم خمس نجوم، فلا شيء يُستبعد.', rider: 'ريم الحربي', tags: [], comment: 'رحلة ممتازة.', excludedAtUtc: null,
    },
  ];

  list(q: RideRatingDisputeQuery): Observable<RideRatingDisputePage> {
    return this.later(() => {
      if (!RIDE_RATING_DISPUTE_FILTERS.includes(q.status)) return fail(400, 'TRIP_RATING_DISPUTE_FILTER_INVALID', 'قيمة الفلتر غير صحيحة.');
      const keep: Record<RideRatingDisputeFilter, (s: string) => boolean> = {
        open: (s) => s === 'open', accepted: (s) => s === 'accepted', refused: (s) => s === 'refused',
        decided: (s) => s !== 'open', all: () => true,
      };
      const all = this.records.map((r) => this.view(r.dispute));
      const items = sortRatingDisputes(all.filter((d) => keep[q.status](d.statusKey)));
      const open = all.filter((d) => d.statusKey === 'open');
      const start = (q.pageNumber - 1) * q.pageSize;
      return of({
        items: items.slice(start, start + q.pageSize),
        counts: { open: open.length, oldestOpenAtUtc: open.map((d) => d.openedAtUtc ?? '').filter(Boolean).sort()[0] ?? null },
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
        totalCount: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / q.pageSize)),
      });
    });
  }

  get(disputeId: string): Observable<RideRatingDisputeDetail> {
    return this.later(() => {
      const r = this.find(disputeId);
      if (!r) return fail(404, 'TRIP_RATING_DISPUTE_NOT_FOUND', 'الاعتراض غير موجود.');
      return of(this.detail(r));
    });
  }

  /**
   * TAS-3904, tests and demos only: the rider rates now (the trip gets `stars`), as happens on the
   * real relay while a dispute waits.
   */
  rateNow(disputeId: string, stars: number): void {
    const r = this.find(disputeId);
    if (r) r.dispute = { ...r.dispute, ratingStars: stars };
  }

  /** TAS-3904, tests and demos only: the rider's rating window ends now. */
  endRatingWindow(disputeId: string): void {
    const r = this.find(disputeId);
    if (r) r.dispute = { ...r.dispute, refusableFromUtc: new Date(Date.now() - 1000).toISOString() };
  }

  decide(disputeId: string, decision: RideRatingDecision, note: string): Observable<void> {
    return this.later(() => {
      const r = this.find(disputeId);
      if (!r) return fail(404, 'TRIP_RATING_DISPUTE_NOT_FOUND', 'الاعتراض غير موجود.');
      const text = note.trim();
      if (!text) return fail(400, 'TRIP_RATING_DISPUTE_DECISION_NOTE_REQUIRED', 'اكتب ملاحظة القرار.');
      if (text.length > RIDE_RATING_DISPUTE_RULES.noteMax) return fail(400, 'TRIP_RATING_DISPUTE_DECISION_NOTE_TOO_LONG', 'الملاحظة أطول من 1000 حرف.');
      if (r.dispute.statusKey !== 'open') return fail(409, 'TRIP_RATING_DISPUTE_DECIDED', 'تمّ البتّ في هذا الاعتراض من قبل.');
      if (decision === 'accept' && r.dispute.ratingStars === null) {
        return fail(409, 'TRIP_RATING_DISPUTE_NOTHING_TO_EXCLUDE', 'لا يوجد تقييم لهذه الرحلة لاستبعاده حتى الآن.');
      }
      if (decision === 'refuse' && !refusable(r.dispute)) {
        return fail(409, 'TRIP_RATING_DISPUTE_TOO_EARLY_TO_REFUSE', 'لا يمكن رفض الاعتراض قبل انتهاء مهلة تقييم الراكب.');
      }
      const now = new Date().toISOString();
      const accepted = decision === 'accept';
      r.dispute = {
        ...r.dispute, statusKey: accepted ? 'accepted' : 'refused', decidedAtUtc: now, decidedBy: 'Super Admin',
        ratingExclusionKey: accepted && !r.dispute.ratingExclusionKey ? 'dispute' : r.dispute.ratingExclusionKey,
      };
      if (accepted && !r.excludedAtUtc) r.excludedAtUtc = now;
      r.decisionNote = text;
      return of(undefined);
    });
  }

  private find(id: string): LocalRecord | undefined {
    return this.records.find((r) => r.dispute.disputeId === id);
  }

  /** The dispute as the relay sends it now: awaitingRating = open, not rated, still in the window. */
  private view(d: RideRatingDispute): RideRatingDispute {
    return { ...d, awaitingRating: d.statusKey === 'open' && d.ratingStars === null && !refusable(d) };
  }

  private detail(r: LocalRecord): RideRatingDisputeDetail {
    const d = this.view(r.dispute);
    const trip: RideTripDetail = {
      trip: {
        tripId: d.tripId, statusKey: 'completed', statusText: null, createdAtUtc: ago(3200), statusChangedAtUtc: ago(3150),
        pickupAddress: 'حي النرجس — طريق الملك سلمان', dropoffAddress: 'مطار الملك خالد الدولي',
        pickup: { latitude: 24.8312, longitude: 46.6603, address: null }, dropoff: { latitude: 24.9578, longitude: 46.6988, address: null },
        categoryKey: 'economy', categoryName: null, fareHalalas: 5450, paymentMethod: 'card',
        vehicle: { make: 'تويوتا', model: 'كامري', color: 'أبيض', year: 2022, plateNumber: 'ح ص ر 4821' },
        driverLocation: null, etaSeconds: null,
      },
      rider: { userId: 'u1', driverId: null, name: r.rider },
      driver: { userId: d.driverUserId, driverId: 'd1', name: d.driverName },
      endReason: null, endedBy: null, canEndForEmergency: false, events: [], offers: [],
      rating: d.ratingStars === null ? null : {
        stars: d.ratingStars, tags: r.tags, comment: r.comment, ratedAtUtc: ago(3100), skippedAtUtc: null,
        exclusionKey: d.ratingExclusionKey, excludedAtUtc: r.excludedAtUtc,
      },
      money: null,
    };
    // TAS-3904: the relay's rules after BUG-4889.
    const open = d.statusKey === 'open';
    const canAccept = open && d.ratingStars !== null;
    const canRefuse = open && refusable(d);
    return { dispute: d, decisionNote: r.decisionNote, canDecide: canAccept || canRefuse, canAccept, canRefuse, trip };
  }

  private later<T>(fn: () => Observable<T>): Observable<T> {
    return timer(LATENCY_MS).pipe(mergeMap(() => defer(fn)));
  }
}
