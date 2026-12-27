import { LoginService } from '../services/login/login.service';

export type NotificationChannel = 'Browser' | 'Email' | 'Sms';
export type NotificationScope = 'Platform' | 'PlatformAndUser';

/** Row of GET/PUT /api/profile/notification-preferences — only keys an admin controls personally. */
export interface UserNotificationPreference {
  key: string;
  channel: NotificationChannel;
  title: string;
  description: string;
  isEnabled: boolean;
  isPlatformEnabled: boolean;
  isEffective: boolean;
  isDeliveryActive: boolean;
}

/** Row of GET/PUT /api/settings/notifications — every catalog key with its platform switch. */
export interface PlatformNotificationSetting {
  key: string;
  // Plain string too — the backend may add channels/scopes before the frontend knows them.
  channel: NotificationChannel | string;
  scope: NotificationScope | string;
  title: string;
  description: string;
  isEnabled: boolean;
  isDeliveryActive: boolean;
  updatedAt: string | null;
}

/** Send only the keys that changed; omitted keys keep their value. */
export interface NotificationPreferenceUpdate {
  items: { key: string; isEnabled: boolean }[];
}

export interface PlatformGeneralSettings {
  platformName: string;
  platformUrl: string;
  supportEmail: string;
  /** IANA id, e.g. Asia/Riyadh. */
  timeZone: string;
  /** null = never saved, these are the built-in defaults. */
  updatedAt: string | null;
  /**
   * Fixed platform-wide (BUG-4131): the API accepts only the current value, so the field is shown
   * read-only. Missing on older backends → treated as editable.
   */
  isTimeZoneReadOnly?: boolean;
  isPlatformUrlReadOnly?: boolean;
  isSupportEmailReadOnly?: boolean;
}

/** The PUT body: the four values only, every time (full replace). */
export type UpdatePlatformGeneralSettings = Pick<PlatformGeneralSettings, 'platformName' | 'platformUrl' | 'supportEmail' | 'timeZone'>;

/** What is sent: the four values, plus the version check (TAS-3308). */
export type UpdatePlatformGeneralSettingsRequest = UpdatePlatformGeneralSettings & {
  /**
   * TAS-3308: the updatedAt the form was loaded with, unchanged. The server refuses with
   * 409 PLATFORM_SETTINGS_CONFLICT when the settings were saved since. Left out when the
   * settings were never saved (updatedAt null): the first save has nothing to compare.
   */
  expectedUpdatedAt?: string;
};

/** GET/PUT /api/settings/review-reward — stay-review cashback, paid as wallet points. */
export interface ReviewRewardSettings {
  /** Saved amount, kept while the reward is off. 0 only in older data that was turned off with 0. */
  amountSar: number;
  /** round(amountSar / pointsToSarRate), display only. */
  points: number;
  /** SAR value of one point (wallet setting, read-only here). Always above 0. */
  pointsToSarRate: number;
  /** Never true while amountSar is 0. */
  isEnabled: boolean;
  /** Locked in the main backend: show the card read-only, a PUT answers 409. */
  isReadOnly: boolean;
  /** Put in the field when the reward is turned on and amountSar is 0. */
  defaultAmountSar: number;
  maxAmountSar: number;
  /**
   * Smallest amount that still rounds to 1 point at the current rate (newer backends only).
   * Missing → the page works it out from pointsToSarRate.
   */
  minAmountSar?: number | null;
  /** null = still the platform defaults. */
  updatedAt: string | null;
}

/** Send the switch, the amount, or both ({} answers 400). */
export interface UpdateReviewReward {
  isEnabled?: boolean;
  amountSar?: number;
}

/** Fallbacks for when the GET response leaves defaultAmountSar / maxAmountSar out. */
export const REVIEW_REWARD_LIMITS = {
  min: 0,
  max: 1000,
  defaultAmount: 5,
} as const;

export const NotificationKeys = {
  BrowserRealtime: 'browser.realtime',
  EmailDailyDigest: 'email.daily_digest',
  EmailNewServiceRequests: 'email.new_service_requests',
  SmsUrgentBooking: 'sms.urgent_booking',
  EmailMonthlyReport: 'email.monthly_report',
} as const;

/** Settings.* permissions, lower-cased like the rest of the login permission checks. */
export const SETTINGS_PERMISSIONS = {
  view: 'settings.view',
  manage: 'settings.manage',
} as const;

export function hasSettingsPermission(login: LoginService, permission: string): boolean {
  const perms = login.permissions().map(p => p.toLowerCase());
  // Settings.Manage implies Settings.View (seeded dependency on the backend).
  if (permission === SETTINGS_PERMISSIONS.view && perms.includes(SETTINGS_PERMISSIONS.manage)) return true;
  return perms.includes(permission);
}

/** Static IANA list for the time zone picker; only the id is ever sent. */
export const TIME_ZONE_OPTIONS: { id: string; offset: string; labelAr: string; labelEn: string }[] = [
  { id: 'Asia/Riyadh', offset: '+03:00', labelAr: 'الرياض، المملكة العربية السعودية', labelEn: 'Riyadh, Saudi Arabia' },
  { id: 'Asia/Kuwait', offset: '+03:00', labelAr: 'الكويت', labelEn: 'Kuwait' },
  { id: 'Asia/Qatar', offset: '+03:00', labelAr: 'الدوحة، قطر', labelEn: 'Doha, Qatar' },
  { id: 'Asia/Bahrain', offset: '+03:00', labelAr: 'المنامة، البحرين', labelEn: 'Manama, Bahrain' },
  { id: 'Asia/Baghdad', offset: '+03:00', labelAr: 'بغداد، العراق', labelEn: 'Baghdad, Iraq' },
  { id: 'Asia/Amman', offset: '+03:00', labelAr: 'عمّان، الأردن', labelEn: 'Amman, Jordan' },
  { id: 'Asia/Dubai', offset: '+04:00', labelAr: 'دبي، الإمارات العربية المتحدة', labelEn: 'Dubai, United Arab Emirates' },
  { id: 'Asia/Muscat', offset: '+04:00', labelAr: 'مسقط، عُمان', labelEn: 'Muscat, Oman' },
  { id: 'Africa/Cairo', offset: '+02:00', labelAr: 'القاهرة، مصر', labelEn: 'Cairo, Egypt' },
  { id: 'Europe/London', offset: '+00:00', labelAr: 'لندن، المملكة المتحدة', labelEn: 'London, United Kingdom' },
  { id: 'UTC', offset: '+00:00', labelAr: 'التوقيت العالمي المنسق', labelEn: 'Coordinated Universal Time' },
];
