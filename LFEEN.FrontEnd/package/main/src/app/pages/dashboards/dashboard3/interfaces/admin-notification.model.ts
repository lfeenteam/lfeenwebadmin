export type AdminNotificationType =
  | 'ComplaintCreated'
  | 'ComplaintAssignedToYou'
  | 'PropertyReviewRequested'
  | 'UnitReviewRequested'
  | 'MerchantRegistrationRequested'
  | 'SupportTicketCreated'
  | 'SupportTicketReplied'
  | 'ClientInquiryCreated'
  | 'ContactUsRequestCreated'
  | 'SubscriptionOrderCreated'
  | 'SettlementFailed'
  | 'SettlementRequiresReview'
  | 'PaymentIssueReported'
  | 'RefundRequested'
  | 'MerchantSettlementDebt'
  | 'BookingIssueReported'
  | 'SystemAlert'
  | 'DemoActivationRequested'
  | 'DemoSignupOpened'
  | 'DemoSignupCompleted'
  | 'DataMigrationRequestOpened';

export interface AdminNotification {
  id: string;
  // Plain string too — the backend may add types before the frontend knows them.
  type: AdminNotificationType | string;
  title: string;
  body: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  referenceId: string | null;
  referenceType: string | null;
  /** TAS-3677: `ride` for types starting with "Ride", `lfeen` for the rest. Older servers don't send it. */
  platform?: 'lfeen' | 'ride';
}

/** TAS-3677: a notification's platform: the server's, else the same rule the server uses. */
export function notificationPlatform(n: { platform?: string | null; type?: string | null }): 'lfeen' | 'ride' {
  if (n.platform === 'ride' || n.platform === 'lfeen') return n.platform;
  return (n.type ?? '').startsWith('Ride') ? 'ride' : 'lfeen';
}

export interface AdminNotificationList {
  items: AdminNotification[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

// SignalR payload carries both languages because the hub connection outlives a language switch.
export interface AdminNotificationRealtimeEvent {
  id: string;
  type: AdminNotificationType | string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  isRead: boolean;
  createdAt: string;
  referenceId: string | null;
  referenceType: string | null;
  unreadCount: number;
  /** TAS-3677 (see AdminNotification.platform). */
  platform?: 'lfeen' | 'ride';
  // browser.realtime (platform AND personal) at send time; only the pop-up honours it.
  // Optional: older backends don't send it.
  showBrowserAlert?: boolean;
}

export interface UnreadCountResponse {
  unreadCount: number;
}

export interface NotificationActionResponse {
  success: boolean;
  message: string;
}

export interface AdminNotificationQuery {
  page?: number;
  pageSize?: number;
  isRead?: boolean | null;
  type?: string | null;
  /** Matches any of these types; sent as a repeated `types` query param. */
  types?: string[] | null;
  /** TAS-3677: one platform's notifications; absent = all of them (as before). */
  platform?: 'lfeen' | 'ride' | null;
}

export type NotificationCategory = 'all' | 'complaints' | 'reviews' | 'inquiries' | 'finance' | 'system';
export type NotificationSeverity = 'error' | 'warning' | 'info' | 'neutral';
