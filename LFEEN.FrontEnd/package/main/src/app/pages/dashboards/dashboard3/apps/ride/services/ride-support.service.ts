import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Params } from '@angular/router';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_SUPPORT_OUTCOMES, RIDE_SUPPORT_RULES, RideSupportCase, RideSupportDetail, RideSupportFilter, RideSupportKindFilter, RideSupportMessage,
  RideSupportPage, RideSupportThread,
} from '../interfaces/ride-support.model';
import { RideTripDetail } from '../interfaces/ride-trips.model';
import { toSupportDetail, toSupportPage, toSupportThread } from '../utils/ride-support-normalize';

/**
 * TAS-3673: true = the lost items & complaints pages work on local sample data with no request to
 * the admin API (a demo, or while the relay is down). The relay api/admin/ride/support-cases is
 * built (TAS-3670), so this stays false. The local source follows the same rules and error codes,
 * the case's conversation (TAS-3818) included.
 */
export const RIDE_SUPPORT_LOCAL_DATA = true; // TODO TAS-3818: local trial only, set back to false before committing

export interface RideSupportQuery {
  status: RideSupportFilter;
  kind: RideSupportKindFilter;
  pageNumber: number;
  pageSize: number;
  /** TAS-3818: only open cases waiting for a support reply. Sent only when true. */
  awaitingReply?: boolean;
}

/** What the lost items & complaints pages need, from the relay or from local data. */
export abstract class RideSupportApi {
  abstract list(query: RideSupportQuery): Observable<RideSupportPage>;
  abstract get(caseId: string): Observable<RideSupportDetail>;
  /** Moves the case to in_review under this admin's name. */
  abstract take(caseId: string): Observable<void>;
  /** Closes the case with an outcome its kind accepts and a required internal note. */
  abstract resolve(caseId: string, outcome: string, note: string): Observable<void>;
  /** TAS-3818: the case's conversation with its reporter, oldest first. */
  abstract messages(caseId: string): Observable<RideSupportThread>;
  /**
   * TAS-3818: a text reply (≤ 1000). clientMessageId: a new id per message, the same one when the
   * same message is sent again, so a retry never makes a second message or notification.
   */
  abstract sendText(caseId: string, text: string, clientMessageId: string): Observable<void>;
  /** TAS-3818: a photo reply (an image ≤ 5 MB), same clientMessageId rule. */
  abstract sendPhoto(caseId: string, file: Blob, clientMessageId: string): Observable<void>;
  /** TAS-3818: a photo message's picture, through the relay (it needs the admin's token). */
  abstract photo(caseId: string, messageId: string): Observable<Blob>;
}

/** The admin API relay. Writes are sent once (no retry); ids are URL-encoded. */
@Injectable()
export class RideSupportHttpService extends RideSupportApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/support-cases`;

  list(q: RideSupportQuery): Observable<RideSupportPage> {
    let params = new HttpParams()
      .set('status', q.status)
      .set('kind', q.kind)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    if (q.awaitingReply) params = params.set('awaitingReply', 'true');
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

  messages(caseId: string): Observable<RideSupportThread> {
    return this.http
      .get<unknown>(`${this.base}/${encodeURIComponent(caseId)}/messages`)
      .pipe(map((raw) => toSupportThread(raw, caseId)));
  }

  sendText(caseId: string, text: string, clientMessageId: string): Observable<void> {
    return this.http
      .post<unknown>(`${this.base}/${encodeURIComponent(caseId)}/messages`, { text, clientMessageId })
      .pipe(map(() => undefined));
  }

  sendPhoto(caseId: string, file: Blob, clientMessageId: string): Observable<void> {
    const body = new FormData();
    // No Content-Type header: the browser sets multipart/form-data with its boundary.
    if (typeof File !== 'undefined' && file instanceof File) body.append('file', file, file.name);
    else body.append('file', file);
    body.append('clientMessageId', clientMessageId);
    return this.http.post<unknown>(`${this.base}/${encodeURIComponent(caseId)}/photos`, body).pipe(map(() => undefined));
  }

  photo(caseId: string, messageId: string): Observable<Blob> {
    return this.http.get(`${this.base}/${encodeURIComponent(caseId)}/messages/${encodeURIComponent(messageId)}/photo`, {
      responseType: 'blob',
    });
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

/** TAS-3818: a local conversation message; the photo is kept as a Blob, read back by photo(). */
interface LocalMessage extends RideSupportMessage {
  photo: Blob | null;
  clientMessageId: string | null;
}

interface LocalRecord {
  supportCase: RideSupportCase;
  resolutionNote: string | null;
  rider: string;
  messages: LocalMessage[];
}

function supportCase(p: Partial<RideSupportCase> & Pick<RideSupportCase, 'caseId' | 'tripId' | 'kind' | 'reporterRole' | 'reporterName' | 'captainName' | 'description'>): RideSupportCase {
  return {
    categoryKey: null, categoryText: null, statusKey: 'open', statusText: null, openedAtUtc: ago(60),
    chatOpen: false, chatOpenUntilUtc: null, answerKey: null, answeredAtUtc: null,
    takenBy: null, takenAtUtc: null, resolvedBy: null, resolvedAtUtc: null, outcomeKey: null, outcomeText: null,
    messagesCount: 0, lastMessageAtUtc: null, lastMessageSenderKey: null,
    awaitingSupportReply: false, unansweredMessagesCount: 0, awaitingReplySinceUtc: null,
    ...p,
  };
}

/** A small sample picture for the local conversation (an SVG, so no file is shipped). */
function samplePhoto(): Blob {
  const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300'><rect width='400' height='300' fill='#dde5ee'/>"
    + "<rect x='140' y='70' width='120' height='170' rx='34' fill='#28313c'/>"
    + "<rect x='165' y='45' width='70' height='40' rx='18' fill='none' stroke='#28313c' stroke-width='12'/></svg>";
  return new Blob([svg], { type: 'image/svg+xml' });
}

function message(p: Partial<LocalMessage> & Pick<LocalMessage, 'messageId' | 'senderKey' | 'sentAtUtc'>): LocalMessage {
  return { senderName: null, text: null, hasPhoto: false, photo: null, clientMessageId: null, ...p };
}

/** The conversation fields the relay adds to each case (TAS-3818), worked out from the messages. */
function withThread(r: LocalRecord): RideSupportCase {
  const c = r.supportCase;
  const msgs = r.messages;
  let unanswered = 0;
  for (let i = msgs.length - 1; i >= 0 && msgs[i].senderKey === 'reporter'; i--) unanswered++;
  const open = c.statusKey !== 'resolved';
  const last = msgs[msgs.length - 1];
  return {
    ...c,
    messagesCount: msgs.length,
    lastMessageAtUtc: last?.sentAtUtc ?? null,
    lastMessageSenderKey: last?.senderKey ?? null,
    awaitingSupportReply: open && unanswered > 0,
    unansweredMessagesCount: open ? unanswered : 0,
    awaitingReplySinceUtc: open && unanswered ? msgs[msgs.length - unanswered].sentAtUtc : null,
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
      messages: [
        message({ messageId: 'm-101', senderKey: 'reporter', text: 'السلام عليكم، هل وجد الكابتن الحقيبة؟', sentAtUtc: ago(2250) }),
        message({ messageId: 'm-102', senderKey: 'support', senderName: 'منى العمري', text: 'وعليكم السلام، نتواصل مع الكابتن الآن وسنبلغك.', sentAtUtc: ago(2230) }),
        message({ messageId: 'm-103', senderKey: 'reporter', text: 'هذه صورة الحقيبة للتوضيح.', hasPhoto: true, photo: samplePhoto(), sentAtUtc: ago(30) }),
        message({ messageId: 'm-104', senderKey: 'reporter', text: 'أحتاجها قبل المساء إن أمكن.', sentAtUtc: ago(25) }),
      ],
    },
    {
      supportCase: supportCase({
        caseId: 'c41d0902-2c3d-4e4f-8a21-bb22cc33dd02', tripId: '21a07b11-3e2f-4a5b-9c8d-1f2e3d4c5b6a', kind: 'complaint',
        reporterRole: 'rider', reporterName: 'عبدالله القحطاني', captainName: 'فهد الشمري',
        categoryKey: 'driver_behavior', categoryText: 'سلوك الكابتن',
        description: 'تحدث الكابتن بأسلوب غير لائق عندما طلبت تشغيل التكييف.', openedAtUtc: ago(1310),
      }),
      resolutionNote: null, rider: 'عبدالله القحطاني',
      messages: [
        message({ messageId: 'm-201', senderKey: 'reporter', text: 'أرجو اتخاذ إجراء، فهذه ليست المرة الأولى.', sentAtUtc: ago(1300) }),
      ],
    },
    {
      supportCase: supportCase({
        caseId: '5b7e3303-3d4e-4f50-9b32-cc33dd44ee03', tripId: '2148f3a0-4f5e-4d6c-8b7a-2e3f4a5b6c7d', kind: 'lost_item',
        reporterRole: 'driver', reporterName: 'ماجد الدوسري', captainName: 'ماجد الدوسري',
        description: 'وجدت هاتفًا أبيض تحت المقعد الأمامي بعد الرحلة.', openedAtUtc: ago(460),
        chatOpen: true, chatOpenUntilUtc: new Date(Date.now() + 60 * 3_600_000).toISOString(),
      }),
      resolutionNote: null, rider: 'سارة المطيري',
      messages: [],
    },
    {
      supportCase: supportCase({
        caseId: 'e90a7404-4e5f-4061-8c43-dd44ee55ff04', tripId: '2146a1e4-5a6b-4c7d-9e8f-3a4b5c6d7e8f', kind: 'complaint',
        reporterRole: 'rider', reporterName: 'لمى الغامدي', captainName: 'خالد الزهراني',
        categoryKey: 'fare_issue', categoryText: 'الأجرة', description: 'دُفعت أجرة أعلى من السعر الظاهر عند الطلب.', openedAtUtc: ago(95),
      }),
      resolutionNote: null, rider: 'لمى الغامدي',
      messages: [],
    },
    {
      supportCase: supportCase({
        caseId: 'a7c5e805-5f60-4172-9d54-ee55ff660005', tripId: '2145b2f5-6b7c-4d8e-9f0a-4b5c6d7e8f90', kind: 'complaint',
        reporterRole: 'driver', reporterName: 'تركي السبيعي', captainName: 'تركي السبيعي',
        categoryKey: 'rider_behavior', categoryText: 'سلوك الراكب', description: 'دخّن الراكب داخل السيارة رغم التنبيه.',
        statusKey: 'in_review', openedAtUtc: ago(2700), takenBy: 'منى العمري', takenAtUtc: ago(2600),
      }),
      resolutionNote: null, rider: 'يوسف العنزي',
      messages: [
        message({ messageId: 'm-501', senderKey: 'reporter', text: 'بقيت رائحة الدخان في السيارة حتى اليوم التالي.', sentAtUtc: ago(2650) }),
        message({ messageId: 'm-502', senderKey: 'support', senderName: 'منى العمري', text: 'شكرًا لك، سجّلنا الملاحظة على حساب الراكب.', sentAtUtc: ago(2590) }),
      ],
    },
    {
      supportCase: supportCase({
        caseId: '3e2b9006-6071-4283-8e65-ff6600770006', tripId: '2144c3a6-7c8d-4e9f-8a1b-5c6d7e8f9012', kind: 'lost_item',
        reporterRole: 'rider', reporterName: 'هند الشهري', captainName: 'بدر الحارثي', description: 'محفظة بنية فيها بطاقات.',
        statusKey: 'resolved', openedAtUtc: ago(5200), answerKey: 'found', answeredAtUtc: ago(5150),
        takenBy: 'منى العمري', takenAtUtc: ago(5100), resolvedBy: 'منى العمري', resolvedAtUtc: ago(4900), outcomeKey: 'returned',
      }),
      resolutionNote: 'سلّم الكابتن المحفظة للراكبة في اليوم نفسه.', rider: 'هند الشهري',
      messages: [
        message({ messageId: 'm-601', senderKey: 'reporter', text: 'هل وُجدت المحفظة؟', sentAtUtc: ago(5160) }),
        message({ messageId: 'm-602', senderKey: 'support', senderName: 'منى العمري', text: 'نعم، وسيسلّمها الكابتن اليوم.', sentAtUtc: ago(5120) }),
      ],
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
      const all = this.records.map(withThread);
      const items = sortSupportCases(all.filter((c) =>
        keepStatus[q.status](c.statusKey) && (q.kind === 'all' || c.kind === q.kind) && (!q.awaitingReply || c.awaitingSupportReply)));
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
          awaitingReply: all.filter((c) => c.awaitingSupportReply).length,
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

  // ── TAS-3818: the case's conversation ──────────────────────────────────────

  messages(caseId: string): Observable<RideSupportThread> {
    return this.later(() => {
      const r = this.find(caseId);
      if (!r) return fail(404, 'TRIP_SUPPORT_CASE_NOT_FOUND', 'البلاغ غير موجود.');
      return of({
        caseId,
        canSend: r.supportCase.statusKey !== 'resolved',
        messages: r.messages.map((m): RideSupportMessage => ({
          messageId: m.messageId, senderKey: m.senderKey, senderName: m.senderName, text: m.text, hasPhoto: m.hasPhoto, sentAtUtc: m.sentAtUtc,
        })),
      });
    });
  }

  sendText(caseId: string, text: string, clientMessageId: string): Observable<void> {
    return this.later(() => {
      const r = this.find(caseId);
      if (!r) return fail(404, 'TRIP_SUPPORT_CASE_NOT_FOUND', 'البلاغ غير موجود.');
      if (r.supportCase.statusKey === 'resolved') return fail(409, 'TRIP_SUPPORT_CASE_CLOSED', 'البلاغ مغلق، فلا يمكن الرد عليه.');
      const words = (text ?? '').trim();
      if (!words) return fail(400, 'TRIP_SUPPORT_MESSAGE_REQUIRED', 'اكتب نص الرد أو أرفق صورة.');
      if (words.length > RIDE_SUPPORT_RULES.messageMax) return fail(400, 'TRIP_SUPPORT_MESSAGE_TOO_LONG', 'الرد أطول من 1000 حرف.');
      // The same clientMessageId again (a retry) is the same message: nothing is added.
      if (!this.sentBefore(r, clientMessageId)) {
        r.messages.push(message({ messageId: `m-${Date.now()}-${r.messages.length}`, senderKey: 'support', senderName: 'Super Admin', text: words, sentAtUtc: new Date().toISOString(), clientMessageId }));
      }
      return of(undefined);
    });
  }

  sendPhoto(caseId: string, file: Blob, clientMessageId: string): Observable<void> {
    return this.later(() => {
      const r = this.find(caseId);
      if (!r) return fail(404, 'TRIP_SUPPORT_CASE_NOT_FOUND', 'البلاغ غير موجود.');
      if (r.supportCase.statusKey === 'resolved') return fail(409, 'TRIP_SUPPORT_CASE_CLOSED', 'البلاغ مغلق، فلا يمكن الرد عليه.');
      if (!file || !(file.type || '').startsWith('image/') || file.size > RIDE_SUPPORT_RULES.photoMaxBytes) {
        return fail(400, 'TRIP_SUPPORT_MESSAGE_PHOTO_INVALID', 'الملف ليس صورة، أو حجمه أكبر من 5 ميجابايت.');
      }
      if (!this.sentBefore(r, clientMessageId)) {
        r.messages.push(message({ messageId: `m-${Date.now()}-${r.messages.length}`, senderKey: 'support', senderName: 'Super Admin', hasPhoto: true, photo: file, sentAtUtc: new Date().toISOString(), clientMessageId }));
      }
      return of(undefined);
    });
  }

  /** Answered at once (no latency): a picture already in memory. */
  photo(caseId: string, messageId: string): Observable<Blob> {
    return defer(() => {
      const m = this.find(caseId)?.messages.find((x) => x.messageId === messageId);
      return m?.photo ? of(m.photo) : fail(404, 'TRIP_SUPPORT_CASE_NOT_FOUND', 'الصورة غير موجودة.');
    });
  }

  private sentBefore(r: LocalRecord, clientMessageId: string): boolean {
    return !!clientMessageId && r.messages.some((m) => m.clientMessageId === clientMessageId);
  }

  private takeIt(r: LocalRecord): void {
    r.supportCase = { ...r.supportCase, statusKey: 'in_review', takenBy: 'Super Admin', takenAtUtc: new Date().toISOString() };
  }

  private find(id: string): LocalRecord | undefined {
    return this.records.find((r) => r.supportCase.caseId === id);
  }

  private detail(r: LocalRecord): RideSupportDetail {
    const c = withThread(r);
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
