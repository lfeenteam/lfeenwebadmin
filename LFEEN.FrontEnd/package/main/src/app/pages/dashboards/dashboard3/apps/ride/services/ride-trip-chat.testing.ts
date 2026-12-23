import { HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import {
  RIDE_CHAT_REPORT_FILTERS, RIDE_CHAT_RULES, RideChatMessage, RideChatReport, RideChatReportsPage, RideChatReportsQuery, RideTripChat,
} from '../interfaces/ride-trip-chat.model';
import { RideTripChatApi } from './ride-trip-chat.service';
import { RideTripsLocalService } from './ride-trips.service';

/**
 * TAS-3664: FOR THE UNIT TESTS ONLY. An in-memory stand-in for the trip-chat relay, with the same
 * rules and error codes. No app code imports this file, so it never reaches a build: the pages read
 * the admin API only (RideTripChatHttpService).
 */

const LATENCY_MS = 250;

function fail(status: number, errorCode: string): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: { success: false, errorCode, message: errorCode } });
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function message(id: string, role: 'rider' | 'driver', minutesAgo: number, text: string | null, extra: Partial<RideChatMessage> = {}): RideChatMessage {
  return {
    messageId: id, senderRole: role, kind: 'text', text, quickReplyKey: null, hasPhoto: false, photoPath: null,
    sentAtUtc: ago(minutesAgo), readAtUtc: ago(minutesAgo - 1), reportsCount: 0, ...extra,
  };
}

/** The trips' local sample (RIDE_TRIPS_LOCAL_DATA): its ids, newest first. */
const SAMPLE_TRIPS = new RideTripsLocalService().ids();

type Role = 'rider' | 'driver';
interface LocalLine { role: Role; kind: RideChatMessage['kind']; text: string | null; key?: string }
interface LocalConv { driverId: string; lines: LocalLine[] }
interface LocalReport { conv: number; line: number; reason: string; note?: string; reviewed?: { by: string; note?: string } }

const L = (role: Role, kind: RideChatMessage['kind'], text: string | null, key?: string): LocalLine => ({ role, kind, text, key });

const REASONS: Record<string, string> = {
  abusive: 'ألفاظ مسيئة',
  harassment: 'تحرّش أو مضايقة',
  spam: 'رسائل مزعجة أو إعلانات',
  other: 'سبب آخر',
};

/** What a reporter wrote, per reason (null = no note). */
const NOTES: Record<string, (string | null)[]> = {
  abusive: ['كلام جارح وغير محترم.', null],
  harassment: ['طلب رقمي الشخصي أكثر من مرة.', null],
  spam: [null, 'يروّج لخدمة خارج التطبيق.'],
  other: ['ادّعى الوصول ولم يكن قد وصل.', 'رسالة مضلِّلة.'],
};

/**
 * Chats for the generated trips. main / extra = [the reported line, the reason]; the reporter is
 * always the other side of the line's sender.
 */
const SCRIPTS: { lines: LocalLine[]; main: [number, string]; extra: [number, string] }[] = [
  {
    lines: [
      L('driver', 'quick_reply', 'أنا في الطريق إليك', 'on_my_way'),
      L('rider', 'text', 'حسنًا، أنا عند المدخل الشمالي.'),
      L('driver', 'quick_reply', 'وصلت إلى نقطة الالتقاء', 'arrived'),
      L('rider', 'text', 'لحظة من فضلك، أنا نازل.'),
      L('driver', 'text', 'بسرعة، وقتي ليس ملكك.'),
      L('rider', 'text', 'لا داعي لهذا الأسلوب.'),
    ],
    main: [4, 'abusive'],
    extra: [5, 'other'],
  },
  {
    lines: [
      L('driver', 'quick_reply', 'أنا في الطريق إليك', 'on_my_way'),
      L('rider', 'text', 'كم بقي على وصولك؟'),
      L('driver', 'text', 'خمس دقائق تقريبًا.'),
      L('rider', 'text', 'أرسل لي رقمك الخاص لنتكلم بعد الرحلة.'),
      L('driver', 'text', 'التواصل عبر التطبيق فقط، شكرًا لك.'),
    ],
    main: [3, 'harassment'],
    extra: [2, 'other'],
  },
  {
    lines: [
      L('rider', 'text', 'هل أنت قريب؟'),
      L('driver', 'photo', null),
      L('driver', 'text', 'احجز معي مباشرة بخصم 30٪ على هذا الرقم.'),
      L('rider', 'text', 'لا، شكرًا.'),
    ],
    main: [2, 'spam'],
    extra: [1, 'spam'],
  },
  {
    lines: [
      L('driver', 'quick_reply', 'أنا في الطريق إليك', 'on_my_way'),
      L('driver', 'quick_reply', 'وصلت إلى نقطة الالتقاء', 'arrived'),
      L('rider', 'text', 'لا أرى سيارتك، أين أنت بالضبط؟'),
      L('driver', 'text', 'بعد دقيقتين أكون عندك.'),
    ],
    main: [1, 'other'],
    extra: [3, 'other'],
  },
  {
    lines: [
      L('driver', 'quick_reply', 'وصلت إلى نقطة الالتقاء', 'arrived'),
      L('rider', 'text', 'انتظر قليلًا.'),
      L('driver', 'text', 'انتظرتك عشر دقائق.'),
      L('rider', 'text', 'لن أعطيك أكثر من نجمة، يا لك من كابتن فاشل.'),
    ],
    main: [3, 'abusive'],
    extra: [2, 'other'],
  },
  {
    lines: [
      L('rider', 'photo', null),
      L('rider', 'text', 'أنا أمام هذا المدخل.'),
      L('driver', 'text', 'وجدتك، أنا قادم.'),
      L('driver', 'text', 'تابع حسابي على إنستغرام لعروض خاصة.'),
    ],
    main: [3, 'spam'],
    extra: [0, 'other'],
  },
];

/** The sample trips (by index) that had a captain, apart from the two hand-made ones (6, 9). */
const GENERATED_TRIPS = [2, 3, 4, 5, 8, 10, 11, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23];

/** The in-memory relay. Its reports sit on trips of the trips' local sample (RideTripsLocalService). */
@Injectable()
export class RideTripChatLocalService extends RideTripChatApi {
  /** A trip whose chat is private (no report, no SOS): the sample's first (running) trip. */
  static readonly PRIVATE_TRIP = SAMPLE_TRIPS[0];
  /** Completed with captain خالد الحربي (d-1000), offered first to سلمان القرني (d-2002). */
  static readonly TRIP_A = SAMPLE_TRIPS[6];
  /** Ended for emergency, captain وليد الشمري (d-1003); it also has an SOS. */
  static readonly TRIP_B = SAMPLE_TRIPS[9];

  private chats = new Map<string, RideTripChat>();
  private list: RideChatReport[] = [];

  constructor() {
    super();
    // Two hand-made trips (the tests lean on them), then a generated set over the sample's trips.
    this.addTrip(6, [
      { driverId: 'd-2002', lines: [L('driver', 'quick_reply', 'أنا في الطريق إليك', 'on_my_way')] },
      {
        driverId: 'd-1000',
        lines: [
          L('rider', 'text', 'أنا عند البوابة الرئيسية للبرج.'),
          L('driver', 'quick_reply', 'وصلت إلى نقطة الالتقاء', 'arrived'),
          L('driver', 'photo', null),
          L('rider', 'text', 'دقيقتان من فضلك.'),
          L('driver', 'text', 'إذا لم تنزل الآن سألغي الرحلة، ولا تضيّع وقتي مرة أخرى.'),
        ],
      },
    ], [{ conv: 1, line: 4, reason: 'abusive', note: 'أسلوب غير لائق وتهديد بالإلغاء.' }]);

    this.addTrip(9, [{
      driverId: 'd-1003',
      lines: [
        L('driver', 'quick_reply', 'أنا في الطريق إليك', 'on_my_way'),
        L('rider', 'text', 'أرسل لي رقمك الشخصي لنتواصل بعد الرحلة.'),
        L('driver', 'text', 'التواصل عبر التطبيق فقط، شكرًا لك.'),
        L('rider', 'text', 'أنت أسوأ كابتن ركبت معه.'),
      ],
    }], [
      { conv: 0, line: 1, reason: 'harassment' },
      { conv: 0, line: 3, reason: 'abusive', reviewed: { by: 'منى العمري', note: 'تم التواصل مع الراكب وتنبيهه إلى سياسة الاستخدام.' } },
    ], true);

    // Every other sample trip that has a captain: a chat from one of the scripts, one report on it,
    // and a second on the odd ones; every fourth trip's first report already reviewed.
    const reviewers = ['منى العمري', 'سالم الغامدي', 'ريم الحربي'];
    GENERATED_TRIPS.forEach((i, g) => {
      const s = SCRIPTS[g % SCRIPTS.length];
      const convs: LocalConv[] = [{ driverId: `d-${1000 + (i % 6)}`, lines: s.lines }];
      // A trip a first captain left: his short chat comes first.
      if (i === 10) convs.unshift({ driverId: 'd-2002', lines: [L('driver', 'quick_reply', 'أنا في الطريق إليك', 'on_my_way'), L('rider', 'text', 'حسنًا، بانتظارك.')] });
      const c = convs.length - 1;
      const reports: LocalReport[] = [{
        conv: c, line: s.main[0], reason: s.main[1], note: NOTES[s.main[1]][g % 2] ?? undefined,
        reviewed: g % 4 === 1 ? { by: reviewers[g % reviewers.length], note: g % 8 === 1 ? 'تم التواصل مع الطرفين وتنبيه المُبلَّغ عنه.' : undefined } : undefined,
      }];
      if (i % 2 === 1) reports.push({ conv: c, line: s.extra[0], reason: s.extra[1], note: NOTES[s.extra[1]][1] ?? undefined });
      this.addTrip(i, convs, reports, i === 14);
    });
  }

  /** One sample trip's chat (times follow the trip's own) and the reports on its messages. */
  private addTrip(index: number, convs: LocalConv[], reports: LocalReport[], sos = false): void {
    const tripId = SAMPLE_TRIPS[index];
    // The sample trip was requested (4 + index × 47) minutes ago; the chat starts two minutes later.
    let at = 4 + index * 47 - 2;
    const conversations = convs.map((c, ci) => ({
      driverId: c.driverId,
      messages: c.lines.map((l, k) => {
        at -= 1.5;
        return message(`m-${index}-${ci}-${k}`, l.role, at, l.text, {
          kind: l.kind,
          quickReplyKey: l.key ?? null,
          hasPhoto: l.kind === 'photo',
          photoPath: l.kind === 'photo' ? `trip-chat/${index}/${ci}-${k}.jpg` : null,
        });
      }),
    }));
    reports.forEach((r, n) => {
      const m = conversations[r.conv].messages[r.line];
      const reportedAgo = Math.max(2, (Date.now() - Date.parse(m.sentAtUtc!)) / 60_000 - 1 - n);
      m.reportsCount += 1;
      this.list.push({
        reportId: `r-${index}-${n + 1}`,
        tripId,
        messageId: m.messageId,
        reasonKey: r.reason,
        reasonText: REASONS[r.reason],
        note: r.note ?? null,
        reporterRole: m.senderRole === 'driver' ? 'rider' : 'driver',
        reportedAtUtc: ago(reportedAgo),
        statusKey: r.reviewed ? 'reviewed' : 'open',
        reviewedAtUtc: r.reviewed ? ago(Math.max(1, reportedAgo - 15)) : null,
        reviewedBy: r.reviewed?.by ?? null,
        reviewNote: r.reviewed?.note ?? null,
        messageSenderRole: m.senderRole,
        messageKind: m.kind,
        messageText: m.text,
        messageQuickReplyKey: m.quickReplyKey,
        messageSentAtUtc: m.sentAtUtc,
      });
    });
    this.chats.set(tripId, {
      tripId,
      openReports: reports.filter((r) => !r.reviewed).length,
      hasSafetyIncident: sos,
      conversations,
    });
  }

  chat(tripId: string): Observable<RideTripChat> {
    return this.reply(() => {
      const c = this.chats.get(tripId);
      if (!c) throw fail(403, 'TRIP_CHAT_ADMIN_NOT_ALLOWED');
      return structuredClone(c);
    });
  }

  photo(tripId: string, messageId: string): Observable<Blob> {
    return this.reply(() => {
      const found = this.chats.get(tripId)?.conversations.some((c) => c.messages.some((m) => m.messageId === messageId && m.hasPhoto));
      if (!found) throw fail(404, 'TRIP_NOT_FOUND');
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#E8E8E4"/></svg>';
      return new Blob([svg], { type: 'image/svg+xml' });
    });
  }

  reports(q: RideChatReportsQuery): Observable<RideChatReportsPage> {
    return this.reply(() => {
      if (!RIDE_CHAT_REPORT_FILTERS.includes(q.status)) throw fail(400, 'TRIP_CHAT_FILTER_INVALID');
      const t = (r: RideChatReport, key: 'reportedAtUtc' | 'reviewedAtUtc') => Date.parse(r[key] ?? '') || 0;
      const open = this.list.filter((r) => r.statusKey === 'open').sort((x, y) => t(x, 'reportedAtUtc') - t(y, 'reportedAtUtc'));
      const reviewed = this.list.filter((r) => r.statusKey === 'reviewed').sort((x, y) => t(y, 'reviewedAtUtc') - t(x, 'reviewedAtUtc'));
      const all = q.status === 'open' ? open : q.status === 'reviewed' ? reviewed : [...open, ...reviewed];
      const start = (q.page - 1) * q.pageSize;
      return {
        items: structuredClone(all.slice(start, start + q.pageSize)),
        total: all.length,
        page: q.page,
        pageSize: q.pageSize,
        totalPages: Math.max(1, Math.ceil(all.length / q.pageSize)),
        counts: { open: open.length, reviewed: reviewed.length },
      };
    });
  }

  review(reportId: string, note: string): Observable<void> {
    return this.reply(() => {
      const text = (note ?? '').trim();
      if (text.length > RIDE_CHAT_RULES.noteMax) throw fail(400, 'TRIP_CHAT_REPORT_NOTE_TOO_LONG');
      const r = this.list.find((x) => x.reportId === reportId);
      if (!r) throw fail(404, 'TRIP_CHAT_REPORT_NOT_FOUND');
      // A second review leaves the first as it is.
      if (r.statusKey === 'reviewed') return undefined;
      r.statusKey = 'reviewed';
      r.reviewedAtUtc = new Date().toISOString();
      r.reviewedBy = 'Super Admin';
      r.reviewNote = text || null;
      const chat = this.chats.get(r.tripId);
      if (chat) chat.openReports = Math.max(0, chat.openReports - 1);
      return undefined;
    });
  }

  /** Runs `work` after the delay; a thrown HttpErrorResponse becomes the observable's error. */
  private reply<T>(work: () => T): Observable<T> {
    return timer(LATENCY_MS).pipe(
      mergeMap(() => defer(() => {
        try {
          return of(work());
        } catch (err) {
          return throwError(() => err);
        }
      }))
    );
  }
}
