import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  AdminNotificationList,
  AdminNotificationQuery,
  NotificationActionResponse,
  UnreadCountResponse,
} from '../interfaces/admin-notification.model';

@Injectable({
  providedIn: 'root'
})
export class AdminNotificationsService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiBaseUrl}/api/notifications`;

  getTypes(): Observable<string[]> {
    return this.http.get<string[]>(`${this.apiUrl}/types`);
  }

  getNotifications(query: AdminNotificationQuery = {}): Observable<AdminNotificationList> {
    let params = new HttpParams()
      .set('page', query.page ?? 1)
      .set('pageSize', query.pageSize ?? 20);
    if (query.isRead != null) params = params.set('isRead', query.isRead);
    if (query.type) params = params.set('type', query.type);
    for (const type of query.types ?? []) params = params.append('types', type);
    if (query.platform) params = params.set('platform', query.platform);
    return this.http.get<AdminNotificationList>(this.apiUrl, { params });
  }

  /** `platform` (TAS-3677): the bell's count for one platform; absent = every platform (as before). */
  getUnreadCount(platform?: 'lfeen' | 'ride' | null): Observable<UnreadCountResponse> {
    if (!platform) return this.http.get<UnreadCountResponse>(`${this.apiUrl}/unread-count`);
    return this.http.get<UnreadCountResponse>(`${this.apiUrl}/unread-count`, { params: new HttpParams().set('platform', platform) });
  }

  markAsRead(notificationId: string): Observable<NotificationActionResponse> {
    return this.http.patch<NotificationActionResponse>(`${this.apiUrl}/${notificationId}/read`, {});
  }

  /**
   * BUG-4518: `types` marks only those types read (a category tab), sent like GET's (?types=a&types=b).
   * Absent or empty = every notification, exactly as before.
   */
  markAllAsRead(types?: readonly string[]): Observable<NotificationActionResponse> {
    if (!types?.length) return this.http.patch<NotificationActionResponse>(`${this.apiUrl}/read-all`, {});
    let params = new HttpParams();
    for (const type of types) params = params.append('types', type);
    return this.http.patch<NotificationActionResponse>(`${this.apiUrl}/read-all`, {}, { params });
  }

  delete(notificationId: string): Observable<NotificationActionResponse> {
    return this.http.delete<NotificationActionResponse>(`${this.apiUrl}/${notificationId}`);
  }
}
