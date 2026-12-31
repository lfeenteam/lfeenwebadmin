import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Params } from '@angular/router';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_SAFETY_OUTCOMES, RIDE_SAFETY_RULES, RideSafetyDetail, RideSafetyEvent, RideSafetyFilter, RideSafetyIncident, RideSafetyPage,
  RideTripAccident,
} from '../interfaces/ride-safety.model';
import { RideTripDetail } from '../interfaces/ride-trips.model';
import { toSafetyDetail, toSafetyPage } from '../utils/ride-safety-normalize';

/**
 * TAS-3659: true = the SOS pages work on local sample data with no request to the admin API (a demo,
 * or while the relay is down). The relay api/admin/ride/safety-incidents is built (TAS-3656), so
 * this stays false. The local source follows the same rules and error codes.
 */
export const RIDE_SAFETY_LOCAL_DATA = false;

export interface RideSafetyQuery {
  status: RideSafetyFilter;
  pageNumber: number;
  pageSize: number;
}

/** What the SOS pages need, from the relay or from local data. */
export abstract class RideSafetyApi {
  abstract list(query: RideSafetyQuery): Observable<RideSafetyPage>;
  abstract get(incidentId: string): Observable<RideSafetyDetail>;
  /** Stops the repeated alerts. Pressing it again is harmless (the first name stays). */
  abstract acknowledge(incidentId: string): Observable<void>;
  /** Closes the report (acknowledging it first when still open). */
  abstract resolve(incidentId: string, outcome: string, note: string): Observable<void>;
}

/** The admin API relay. Writes are sent once (no retry); ids are URL-encoded. */
@Injectable()
export class RideSafetyHttpService extends RideSafetyApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/safety-incidents`;

  list(q: RideSafetyQuery): Observable<RideSafetyPage> {
    const params = new HttpParams()
      .set('status', q.status)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toSafetyPage(raw, q)));
  }

  get(incidentId: string): Observable<RideSafetyDetail> {
    return this.http.get<unknown>(`${this.base}/${encodeURIComponent(incidentId)}`).pipe(map((raw) => toSafetyDetail(raw, incidentId)));
  }

  acknowledge(incidentId: string): Observable<void> {
    return this.http.post<unknown>(`${this.base}/${encodeURIComponent(incidentId)}/acknowledge`, {}).pipe(map(() => undefined));
  }

  resolve(incidentId: string, outcome: string, note: string): Observable<void> {
    return this.http
      .post<unknown>(`${this.base}/${encodeURIComponent(incidentId)}/resolve`, { outcome, note })
      .pipe(map(() => undefined));
  }
}

/**
 * The list's last filters (its URL query), so "Back to reports" returns to the same tab and page.
 * Root-level and in memory only; empty after a reload.
 */
@Injectable({ providedIn: 'root' })
export class RideSafetyListMemory {
  readonly params = signal<Params>({});
}

// ── Local sample data ─────────────────────────────────────────────────────────

const LATENCY_MS = 250;

function fail(status: number, errorCode: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { success: false, errorCode, message: errorCode } }));
}

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

interface LocalRecord {
  incident: RideSafetyIncident;
  events: RideSafetyEvent[];
  resolutionNote: string | null;
  rider: string;
  driver: string;
  /** TAS-4113: the trip's accident records. */
  accidents?: RideTripAccident[];
}

function incident(p: Partial<RideSafetyIncident> & Pick<RideSafetyIncident, 'incidentId' | 'tripId' | 'reporterRole' | 'reporterName'>): RideSafetyIncident {
  return {
    statusKey: 'open', tripStatusAtReport: 'in_progress', reportedAtUtc: ago(3), lastPressedAtUtc: ago(3), pressCount: 1,
    latitude: 24.7743, longitude: 46.6386, accuracyMeters: 12, locationRecordedAtUtc: ago(3), locationSource: 'reporter',
    acknowledgedAtUtc: null, acknowledgedBy: null, resolvedAtUtc: null, resolvedBy: null, outcome: null,
    alertsSent: 1, nextAlertAtUtc: new Date(Date.now() + 90_000).toISOString(), lastAlertError: null,
    isAutomatic: false, crashDetectedAtUtc: null, reporterSaidSafeAtUtc: null,
    ...p,
  };
}

/** Local sample source (same rules and error codes as the relay), kept in memory. */
@Injectable()
export class RideSafetyLocalService extends RideSafetyApi {
  private records: LocalRecord[] = [
    {
      incident: incident({
        incidentId: '7f3a2c10-5b4e-4a8e-9d11-2a9b6c1e0f01', tripId: '2149270e-8c1d-4f3a-b2a1-7d9e0c4b1a22',
        reporterRole: 'rider', reporterName: 'أحمد العتيبي', reportedAtUtc: ago(6), lastPressedAtUtc: ago(3), pressCount: 3, alertsSent: 3,
      }),
      events: [
        { kind: 'reported', actor: 'rider', note: null, occurredAtUtc: ago(6) },
        { kind: 'alert_sent', actor: 'system', note: null, occurredAtUtc: ago(5.9) },
        { kind: 'pressed_again', actor: 'rider', note: null, occurredAtUtc: ago(5) },
        { kind: 'information_added', actor: 'rider', note: 'السائق غيّر المسار ويرفض التوقف.', occurredAtUtc: ago(4.4) },
        { kind: 'escalated', actor: 'system', note: null, occurredAtUtc: ago(3.9) },
      ],
      resolutionNote: null, rider: 'أحمد العتيبي', driver: 'خالد الشهري',
    },
    {
      // TAS-4113: the phone detected a crash and the captain did not answer within 60 s, so the report
      // came by itself (no press). He then said he is safe; the report stays open for the team.
      incident: incident({
        incidentId: '7f1c9a33-2d6e-4b7f-8c22-3b0a7d2f1e02', tripId: '21a07b11-3e2f-4a5b-9c8d-1f2e3d4c5b6a',
        reporterRole: 'driver', reporterName: 'فهد الدوسري', tripStatusAtReport: 'in_progress', reportedAtUtc: ago(1.5), lastPressedAtUtc: null,
        pressCount: 0, isAutomatic: true, crashDetectedAtUtc: ago(2.5), reporterSaidSafeAtUtc: ago(0.6),
        locationSource: 'driver_last_point', accuracyMeters: null, lastAlertError: 'WEBHOOK_NOT_SET',
        nextAlertAtUtc: new Date(Date.now() + 20_000).toISOString(),
      }),
      events: [
        { kind: 'crash_detected', actor: 'system', note: null, occurredAtUtc: ago(2.5) },
        { kind: 'reported', actor: 'system', note: null, occurredAtUtc: ago(1.5) },
        { kind: 'alert_failed', actor: 'system', note: null, occurredAtUtc: ago(1.4) },
        { kind: 'reporter_safe', actor: 'driver', note: null, occurredAtUtc: ago(0.6) },
      ],
      resolutionNote: null, rider: 'عبدالله الغامدي', driver: 'فهد الدوسري',
      accidents: [
        {
          accidentId: 'a91c4d2e-7b3f-4e1a-9c5d-6f7a8b9c0d11', tripId: '21a07b11-3e2f-4a5b-9c8d-1f2e3d4c5b6a',
          driverUserId: 'd2', driverName: 'فهد الدوسري', tripStatusAtReport: 'in_progress',
          occurredAtUtc: ago(2.5), reportedAtUtc: ago(0.5), detected: true, latitude: 24.7743, longitude: 46.6386,
          note: 'اصطدام خفيف من الخلف عند الإشارة، ولا توجد إصابات.', sosIncidentId: '7f1c9a33-2d6e-4b7f-8c22-3b0a7d2f1e02',
          photos: [{ photoId: 'p1', addedAtUtc: ago(0.55) }, { photoId: 'p2', addedAtUtc: ago(0.52) }],
        },
      ],
    },
    {
      incident: incident({
        incidentId: '7e9d0b44-6a1f-4c3e-8b33-4c1b8e3a2f03', tripId: '2148f3a0-4f5e-4d6c-8b7a-2e3f4a5b6c7d',
        reporterRole: 'rider', reporterName: 'نورة القحطاني', statusKey: 'acknowledged', reportedAtUtc: ago(19), lastPressedAtUtc: ago(19),
        accuracyMeters: 30, acknowledgedAtUtc: ago(17), acknowledgedBy: 'سارة المطيري', nextAlertAtUtc: null,
      }),
      events: [
        { kind: 'reported', actor: 'rider', note: null, occurredAtUtc: ago(19) },
        { kind: 'alert_sent', actor: 'system', note: null, occurredAtUtc: ago(18.9) },
        { kind: 'acknowledged', actor: 'admin', note: 'سارة المطيري', occurredAtUtc: ago(17) },
      ],
      resolutionNote: null, rider: 'نورة القحطاني', driver: 'ماجد العنزي',
    },
    {
      incident: incident({
        incidentId: '7e2f7d55-7b2a-4d4f-9c44-5d2c9f4b3a04', tripId: '2146a1e4-5a6b-4c7d-9e8f-3a4b5c6d7e8f',
        reporterRole: 'rider', reporterName: 'ريم الحربي', statusKey: 'resolved', reportedAtUtc: ago(141), lastPressedAtUtc: ago(141),
        acknowledgedAtUtc: ago(140), acknowledgedBy: 'سارة المطيري', resolvedAtUtc: ago(131), resolvedBy: 'سارة المطيري',
        outcome: 'false_alarm', nextAlertAtUtc: null,
      }),
      events: [
        { kind: 'reported', actor: 'rider', note: null, occurredAtUtc: ago(141) },
        { kind: 'acknowledged', actor: 'admin', note: 'سارة المطيري', occurredAtUtc: ago(140) },
        { kind: 'reporter_safe', actor: 'rider', note: null, occurredAtUtc: ago(135) },
        // As the core writes it: the close note on the event, the outcome on the report.
        { kind: 'resolved', actor: 'admin', note: 'ضغطت الراكبة الزر بالخطأ، وتأكد الفريق منها هاتفيًا.', occurredAtUtc: ago(131) },
      ],
      resolutionNote: 'ضغطت الراكبة الزر بالخطأ، وتأكد الفريق منها هاتفيًا.', rider: 'ريم الحربي', driver: 'بندر السبيعي',
    },
  ];

  list(q: RideSafetyQuery): Observable<RideSafetyPage> {
    return this.later(() => {
      const keep: Record<RideSafetyFilter, (s: string) => boolean> = {
        active: (s) => s !== 'resolved', open: (s) => s === 'open', acknowledged: (s) => s === 'acknowledged',
        resolved: (s) => s === 'resolved', all: () => true,
      };
      if (!keep[q.status]) return fail(400, 'SAFETY_INCIDENT_FILTER_INVALID');
      const all = this.records.map((r) => r.incident);
      const items = sortIncidents(all.filter((i) => keep[q.status](i.statusKey)));
      const open = all.filter((i) => i.statusKey === 'open');
      const start = (q.pageNumber - 1) * q.pageSize;
      return of({
        items: items.slice(start, start + q.pageSize),
        counts: {
          open: open.length,
          acknowledged: all.filter((i) => i.statusKey === 'acknowledged').length,
          oldestOpenReportedAtUtc: open.map((i) => i.reportedAtUtc).sort()[0] ?? null,
        },
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
        totalCount: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / q.pageSize)),
      });
    });
  }

  get(incidentId: string): Observable<RideSafetyDetail> {
    return this.later(() => {
      const r = this.find(incidentId);
      if (!r) return fail(404, 'SAFETY_INCIDENT_NOT_FOUND');
      return of(this.detail(r));
    });
  }

  acknowledge(incidentId: string): Observable<void> {
    return this.later(() => {
      const r = this.find(incidentId);
      if (!r) return fail(404, 'SAFETY_INCIDENT_NOT_FOUND');
      if (r.incident.statusKey === 'open') this.ack(r);
      return of(undefined);
    });
  }

  resolve(incidentId: string, outcome: string, note: string): Observable<void> {
    return this.later(() => {
      const r = this.find(incidentId);
      if (!r) return fail(404, 'SAFETY_INCIDENT_NOT_FOUND');
      if (!(RIDE_SAFETY_OUTCOMES as readonly string[]).includes(outcome)) return fail(400, 'SAFETY_INCIDENT_OUTCOME_INVALID');
      const text = note.trim();
      if (!text) return fail(400, 'SAFETY_INCIDENT_NOTE_REQUIRED');
      if (text.length > RIDE_SAFETY_RULES.noteMax) return fail(400, 'SAFETY_INCIDENT_NOTE_TOO_LONG');
      if (r.incident.statusKey === 'resolved') return fail(409, 'SAFETY_INCIDENT_ALREADY_RESOLVED');
      if (r.incident.statusKey === 'open') this.ack(r);
      const now = new Date().toISOString();
      r.incident = { ...r.incident, statusKey: 'resolved', resolvedAtUtc: now, resolvedBy: 'Super Admin', outcome };
      r.resolutionNote = text;
      r.events = [...r.events, { kind: 'resolved', actor: 'admin', note: text, occurredAtUtc: now }];
      return of(undefined);
    });
  }

  private ack(r: LocalRecord): void {
    const now = new Date().toISOString();
    r.incident = { ...r.incident, statusKey: 'acknowledged', acknowledgedAtUtc: now, acknowledgedBy: 'Super Admin', nextAlertAtUtc: null };
    r.events = [...r.events, { kind: 'acknowledged', actor: 'admin', note: 'Super Admin', occurredAtUtc: now }];
  }

  private find(id: string): LocalRecord | undefined {
    return this.records.find((r) => r.incident.incidentId === id);
  }

  private detail(r: LocalRecord): RideSafetyDetail {
    const i = r.incident;
    const trip: RideTripDetail = {
      trip: {
        tripId: i.tripId, statusKey: i.tripStatusAtReport ?? 'in_progress', statusText: null, createdAtUtc: ago(15), statusChangedAtUtc: ago(9),
        pickupAddress: 'حي الملقا — طريق أنس بن مالك', dropoffAddress: 'حي العليا — برج المملكة',
        pickup: { latitude: 24.8103, longitude: 46.6071, address: null }, dropoff: { latitude: 24.7113, longitude: 46.6744, address: null },
        categoryKey: 'economy', categoryName: null, fareHalalas: 2294, paymentMethod: 'cash',
        vehicle: { make: 'هيونداي', model: 'إلنترا', color: 'رمادي', year: 2023, plateNumber: 'ر س ك 4821' },
        driverLocation: { latitude: 24.7743, longitude: 46.6386, atUtc: ago(0.3) }, etaSeconds: null,
      },
      rider: { userId: 'u1', driverId: null, name: r.rider },
      driver: { userId: null, driverId: 'd1', name: r.driver },
      endReason: null, endedBy: null, canEndForEmergency: i.statusKey !== 'resolved', events: [], offers: [], rating: null, money: null,
    };
    return {
      incident: i,
      resolutionNote: r.resolutionNote,
      canAcknowledge: i.statusKey === 'open',
      canResolve: i.statusKey !== 'resolved',
      events: r.events,
      outcomes: [...RIDE_SAFETY_OUTCOMES],
      trip,
      accidents: r.accidents ?? [],
    };
  }

  private later<T>(fn: () => Observable<T>): Observable<T> {
    return timer(LATENCY_MS).pipe(mergeMap(() => defer(fn)));
  }
}

/** The guide's order: open first (oldest waiting on top), then the rest newest first. */
export function sortIncidents(list: RideSafetyIncident[]): RideSafetyIncident[] {
  const t = (s: string | null) => Date.parse(s ?? '') || 0;
  return [...list].sort((a, b) => {
    const ao = a.statusKey === 'open' ? 0 : 1;
    const bo = b.statusKey === 'open' ? 0 : 1;
    if (ao !== bo) return ao - bo;
    return ao === 0 ? t(a.reportedAtUtc) - t(b.reportedAtUtc) : t(b.reportedAtUtc) - t(a.reportedAtUtc);
  });
}
