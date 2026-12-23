import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Params } from '@angular/router';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_SUPPORT_OUTCOMES, RIDE_SUPPORT_RULES, RideSupportCase, RideSupportDetail, RideSupportFilter, RideSupportKindFilter, RideSupportPage,
} from '../interfaces/ride-support.model';
import { RideTripDetail } from '../interfaces/ride-trips.model';
import { toSupportDetail, toSupportPage } from '../utils/ride-support-normalize';

/**
 * TAS-3673: true = the lost items & complaints pages work on local sample data with no request to
 * the admin API (a demo, or while the relay is down). The relay api/admin/ride/support-cases is
 * built (TAS-3670), so this stays false. The local source follows the same rules and error codes.
 */
export const RIDE_SUPPORT_LOCAL_DATA = false;

export interface RideSupportQuery {
  status: RideSupportFilter;
  kind: RideSupportKindFilter;
  pageNumber: number;
  pageSize: number;
}

/** What the lost items & complaints pages need, from the relay or from local data. */
export abstract class RideSupportApi {
  abstract list(query: RideSupportQuery): Observable<RideSupportPage>;
  abstract get(caseId: string): Observable<RideSupportDetail>;
  /** Moves the case to in_review under this admin's name. */
  abstract take(caseId: string): Observable<void>;
  /** Closes the case with an outcome its kind accepts and a required internal note. */
  abstract resolve(caseId: string, outcome: string, note: string): Observable<void>;
}

/** The admin API relay. Writes are sent once (no retry); ids are URL-encoded. */
@Injectable()
export class RideSupportHttpService extends RideSupportApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/support-cases`;

  list(q: RideSupportQuery): Observable<RideSupportPage> {
    const params = new HttpParams()
      .set('status', q.status)
      .set('kind', q.kind)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toSupportPage(raw, q)));
  }

  get(caseId: string): Observable<RideSupportDetail> {
    return this.http.get<unknown>(`${this.base}/${encodeURIComponent(caseId)}`).pipe(map((raw) => toSupportDetail(raw, caseId)));
  }

  take(caseId: string): Observable<void> {
    return this.http.post<unknown>(`${this.base}/${encodeURIComponent(caseId)}/take`, {}).pipe(map(() => undefined));
  }

  resolve(caseId: string, outcome: string, note: string): Observable<void> {
    return this.http
      .post<unknown>(`${this.base}/${encodeURIComponent(caseId)}/resolve`, { outcome, note })
      .pipe(map(() => undefined));
  }
}

/**
 * The list's last filters (its URL query), so "Back to cases" returns to the same tab and page.
 * Root-level and in memory only; empty after a reload.
 */
@Injectable({ providedIn: 'root' })
export class RideSupportListMemory {
  readonly params = signal<Params>({});
}

/** The guide's order: open first (oldest waiting on top), then in review, then the rest newest first. */
export function sortSupportCases(list: RideSupportCase[]): RideSupportCase[] {
  const rank: Record<string, number> = { open: 0, in_review: 1, resolved: 2 };
  const t = (s: string | null) => Date.parse(s ?? '') || 0;
  return [...list].sort((a, b) => {
    const d = (rank[a.statusKey] ?? 2) - (rank[b.statusKey] ?? 2);
    if (d) return d;
    return a.statusKey === 'resolved' ? t(b.openedAtUtc) - t(a.openedAtUtc) : t(a.openedAtUtc) - t(b.openedAtUtc);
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

interface LocalRecord {
  supportCase: RideSupportCase;
  resolutionNote: string | null;
  rider: string;
}

function supportCase(p: Partial<RideSupportCase> & Pick<RideSupportCase, 'caseId' | 'tripId' | 'kind' | 'reporterRole' | 'reporterName' | 'captainName' | 'description'>): RideSupportCase {
  return {
    categoryKey: null, categoryText: null, statusKey: 'open', statusText: null, openedAtUtc: ago(60),
    chatOpen: false, chatOpenUntilUtc: null, answerKey: null, answeredAtUtc: null,
    takenBy: null, takenAtUtc: null, resolvedBy: null, resolvedAtUtc: null, outcomeKey: null, outcomeText: null,
    ...p,
  };
}

/** Local sample source (same rules and error codes as the relay), kept in memory. */
@Injectable()
export class RideSupportLocalService extends RideSupportApi {
  private records: LocalRecord[] = [
    {
      supportCase: supportCase({
        caseId: '8f2a1c40-1b2c-4d3e-9f10-aa11bb22cc01', tripId: '2149270e-8c1d-4f3a-b2a1-7d9e0c4b1a22', kind: 'lost_item',
        reporterRole: 'rider', reporterName: 'ريم الحربي', captainName: 'سالم العامري',
        description: 'نسيت حقيبة ظهر سوداء على المقعد الخلفي، وفيها حاسوب محمول.', openedAtUtc: ago(2280),
        chatOpen: true, chatOpenUntilUtc: new Date(Date.now() + 30 * 3_600_000).toISOString(), answerKey: 'found', answeredAtUtc: ago(2200),
      }),
      resolutionNote: null, rider: 'ريم الحربي',
    },
    {
      supportCase: supportCase({
        caseId: 'c41d0902-2c3d-4e4f-8a21-bb22cc33dd02', tripId: '21a07b11-3e2f-4a5b-9c8d-1f2e3d4c5b6a', kind: 'complaint',
        reporterRole: 'rider', reporterName: 'عبدالله القحطاني', captainName: 'فهد الشمري',
        categoryKey: 'driver_behavior', categoryText: 'سلوك الكابتن',
        description: 'تحدث الكابتن بأسلوب غير لائق عندما طلبت تشغيل التكييف.', openedAtUtc: ago(1310),
      }),
      resolutionNote: null, rider: 'عبدالله القحطاني',
    },
    {
      supportCase: supportCase({
        caseId: '5b7e3303-3d4e-4f50-9b32-cc33dd44ee03', tripId: '2148f3a0-4f5e-4d6c-8b7a-2e3f4a5b6c7d', kind: 'lost_item',
        reporterRole: 'driver', reporterName: 'ماجد الدوسري', captainName: 'ماجد الدوسري',
        description: 'وجدت هاتفًا أبيض تحت المقعد الأمامي بعد الرحلة.', openedAtUtc: ago(460),
        chatOpen: true, chatOpenUntilUtc: new Date(Date.now() + 60 * 3_600_000).toISOString(),
      }),
      resolutionNote: null, rider: 'سارة المطيري',
    },
    {
      supportCase: supportCase({
        caseId: 'e90a7404-4e5f-4061-8c43-dd44ee55ff04', tripId: '2146a1e4-5a6b-4c7d-9e8f-3a4b5c6d7e8f', kind: 'complaint',
        reporterRole: 'rider', reporterName: 'لمى الغامدي', captainName: 'خالد الزهراني',
        categoryKey: 'fare_issue', categoryText: 'الأجرة', description: 'دُفعت أجرة أعلى من السعر الظاهر عند الطلب.', openedAtUtc: ago(95),
      }),
      resolutionNote: null, rider: 'لمى الغامدي',
    },
    {
      supportCase: supportCase({
        caseId: 'a7c5e805-5f60-4172-9d54-ee55ff660005', tripId: '2145b2f5-6b7c-4d8e-9f0a-4b5c6d7e8f90', kind: 'complaint',
        reporterRole: 'driver', reporterName: 'تركي السبيعي', captainName: 'تركي السبيعي',
        categoryKey: 'rider_behavior', categoryText: 'سلوك الراكب', description: 'دخّن الراكب داخل السيارة رغم التنبيه.',
        statusKey: 'in_review', openedAtUtc: ago(2700), takenBy: 'منى العمري', takenAtUtc: ago(2600),
      }),
      resolutionNote: null, rider: 'يوسف العنزي',
    },
    {
      supportCase: supportCase({
        caseId: '3e2b9006-6071-4283-8e65-ff6600770006', tripId: '2144c3a6-7c8d-4e9f-8a1b-5c6d7e8f9012', kind: 'lost_item',
        reporterRole: 'rider', reporterName: 'هند الشهري', captainName: 'بدر الحارثي', description: 'محفظة بنية فيها بطاقات.',
        statusKey: 'resolved', openedAtUtc: ago(5200), answerKey: 'found', answeredAtUtc: ago(5150),
        takenBy: 'منى العمري', takenAtUtc: ago(5100), resolvedBy: 'منى العمري', resolvedAtUtc: ago(4900), outcomeKey: 'returned',
      }),
      resolutionNote: 'سلّم الكابتن المحفظة للراكبة في اليوم نفسه.', rider: 'هند الشهري',
    },
  ];

  list(q: RideSupportQuery): Observable<RideSupportPage> {
    return this.later(() => {
      const keepStatus: Record<RideSupportFilter, (s: string) => boolean> = {
        active: (s) => s !== 'resolved', open: (s) => s === 'open', in_review: (s) => s === 'in_review',
        resolved: (s) => s === 'resolved', all: () => true,
      };
      if (!keepStatus[q.status] || !['all', 'lost_item', 'complaint'].includes(q.kind)) {
        return fail(400, 'TRIP_SUPPORT_FILTER_INVALID', 'قيمة الفلتر غير صحيحة.');
      }
      const all = this.records.map((r) => r.supportCase);
      const items = sortSupportCases(all.filter((c) => keepStatus[q.status](c.statusKey) && (q.kind === 'all' || c.kind === q.kind)));
      const active = all.filter((c) => c.statusKey !== 'resolved');
      const open = all.filter((c) => c.statusKey === 'open');
      const start = (q.pageNumber - 1) * q.pageSize;
      return of({
        items: items.slice(start, start + q.pageSize),
        counts: {
          open: open.length,
          inReview: all.filter((c) => c.statusKey === 'in_review').length,
          openLostItems: active.filter((c) => c.kind === 'lost_item').length,
          openComplaints: active.filter((c) => c.kind === 'complaint').length,
          oldestOpenAtUtc: open.map((c) => c.openedAtUtc ?? '').filter(Boolean).sort()[0] ?? null,
        },
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
        totalCount: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / q.pageSize)),
      });
    });
  }

  get(caseId: string): Observable<RideSupportDetail> {
    return this.later(() => {
      const r = this.find(caseId);
      if (!r) return fail(404, 'TRIP_SUPPORT_CASE_NOT_FOUND', 'البلاغ غير موجود.');
      return of(this.detail(r));
    });
  }

  take(caseId: string): Observable<void> {
    return this.later(() => {
      const r = this.find(caseId);
      if (!r) return fail(404, 'TRIP_SUPPORT_CASE_NOT_FOUND', 'البلاغ غير موجود.');
      if (r.supportCase.statusKey === 'resolved') return fail(409, 'TRIP_SUPPORT_CASE_CLOSED', 'البلاغ مغلق بالفعل.');
      if (r.supportCase.statusKey === 'open') this.takeIt(r);
      return of(undefined);
    });
  }

  resolve(caseId: string, outcome: string, note: string): Observable<void> {
    return this.later(() => {
      const r = this.find(caseId);
      if (!r) return fail(404, 'TRIP_SUPPORT_CASE_NOT_FOUND', 'البلاغ غير موجود.');
      const c = r.supportCase;
      if (!(RIDE_SUPPORT_OUTCOMES[c.kind] ?? []).includes(outcome)) {
        return fail(400, 'TRIP_SUPPORT_OUTCOME_INVALID', 'النتيجة لا تناسب نوع البلاغ.');
      }
      const text = note.trim();
      if (!text) return fail(400, 'TRIP_SUPPORT_NOTE_REQUIRED', 'اكتب ملاحظة الإغلاق.');
      if (text.length > RIDE_SUPPORT_RULES.noteMax) return fail(400, 'TRIP_SUPPORT_NOTE_TOO_LONG', 'الملاحظة أطول من 1000 حرف.');
      if (c.statusKey === 'resolved') {
        if (c.outcomeKey === outcome) return of(undefined);
        return fail(409, 'TRIP_SUPPORT_CASE_CLOSED', 'أُغلق هذا البلاغ من قبل بنتيجة أخرى.');
      }
      if (c.statusKey === 'open') this.takeIt(r);
      r.supportCase = {
        ...r.supportCase, statusKey: 'resolved', resolvedBy: 'Super Admin', resolvedAtUtc: new Date().toISOString(),
        outcomeKey: outcome, chatOpen: false, chatOpenUntilUtc: null,
      };
      r.resolutionNote = text;
      return of(undefined);
    });
  }

  private takeIt(r: LocalRecord): void {
    r.supportCase = { ...r.supportCase, statusKey: 'in_review', takenBy: 'Super Admin', takenAtUtc: new Date().toISOString() };
  }

  private find(id: string): LocalRecord | undefined {
    return this.records.find((r) => r.supportCase.caseId === id);
  }

  private detail(r: LocalRecord): RideSupportDetail {
    const c = r.supportCase;
    const trip: RideTripDetail = {
      trip: {
        tripId: c.tripId, statusKey: 'completed', statusText: null, createdAtUtc: ago(3000), statusChangedAtUtc: ago(2950),
        pickupAddress: 'حي النرجس — طريق الملك سلمان', dropoffAddress: 'مطار الملك خالد الدولي',
        pickup: { latitude: 24.8312, longitude: 46.6603, address: null }, dropoff: { latitude: 24.9578, longitude: 46.6988, address: null },
        categoryKey: 'economy', categoryName: null, fareHalalas: 5450, paymentMethod: 'card',
        vehicle: { make: 'تويوتا', model: 'كامري', color: 'أبيض', year: 2022, plateNumber: 'ح ص ر 4821' },
        driverLocation: null, etaSeconds: null,
      },
      rider: { userId: 'u1', driverId: null, name: r.rider },
      driver: { userId: null, driverId: 'd1', name: c.captainName },
      endReason: null, endedBy: null, canEndForEmergency: false, events: [], offers: [], rating: null, money: null,
    };
    return {
      supportCase: c,
      resolutionNote: r.resolutionNote,
      canTake: c.statusKey === 'open',
      canResolve: c.statusKey !== 'resolved',
      outcomes: [...(RIDE_SUPPORT_OUTCOMES[c.kind] ?? [])],
      trip,
    };
  }

  private later<T>(fn: () => Observable<T>): Observable<T> {
    return timer(LATENCY_MS).pipe(mergeMap(() => defer(fn)));
  }
}
