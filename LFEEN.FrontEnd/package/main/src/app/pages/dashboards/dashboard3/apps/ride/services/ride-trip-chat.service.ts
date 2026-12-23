import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Params } from '@angular/router';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideChatReportsPage, RideChatReportsQuery, RideTripChat } from '../interfaces/ride-trip-chat.model';
import { toChatReportsPage, toTripChat } from '../utils/ride-trip-chat-normalize';

/** What the trip chat and the reports tab need, from the relay or from local data. */
export abstract class RideTripChatApi {
  /** The trip's chat (403 TRIP_CHAT_ADMIN_NOT_ALLOWED when it has no report and no SOS). */
  abstract chat(tripId: string): Observable<RideTripChat>;
  /** A photo message's picture, through the relay (never Ride's own photoPath). */
  abstract photo(tripId: string, messageId: string): Observable<Blob>;
  abstract reports(query: RideChatReportsQuery): Observable<RideChatReportsPage>;
  /** Marks a report reviewed. A second review leaves the first as it is. */
  abstract review(reportId: string, note: string): Observable<void>;
}

/** The admin API relay. The review is sent once (no retry); ids are URL-encoded. */
@Injectable()
export class RideTripChatHttpService extends RideTripChatApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride`;

  chat(tripId: string): Observable<RideTripChat> {
    return this.http
      .get<unknown>(`${this.base}/trips/${encodeURIComponent(tripId)}/chat`)
      .pipe(map((raw) => toTripChat(raw, tripId)));
  }

  photo(tripId: string, messageId: string): Observable<Blob> {
    return this.http.get(
      `${this.base}/trips/${encodeURIComponent(tripId)}/chat/messages/${encodeURIComponent(messageId)}/photo`,
      { responseType: 'blob' }
    );
  }

  reports(q: RideChatReportsQuery): Observable<RideChatReportsPage> {
    const params = new HttpParams().set('status', q.status).set('page', String(q.page)).set('pageSize', String(q.pageSize));
    return this.http.get<unknown>(`${this.base}/trip-chat-reports`, { params }).pipe(map((raw) => toChatReportsPage(raw, q)));
  }

  review(reportId: string, note: string): Observable<void> {
    const text = (note ?? '').trim();
    return this.http
      .post<unknown>(`${this.base}/trip-chat-reports/${encodeURIComponent(reportId)}/review`, { note: text || null })
      .pipe(map(() => undefined));
  }
}

/**
 * The reports tab's last filters (its URL query), so "Back" on a trip opened from a report returns
 * to the same filter and page. Root-level and in memory only; empty after a reload.
 */
@Injectable({ providedIn: 'root' })
export class RideTripChatReportsMemory {
  readonly params = signal<Params>({});
}
