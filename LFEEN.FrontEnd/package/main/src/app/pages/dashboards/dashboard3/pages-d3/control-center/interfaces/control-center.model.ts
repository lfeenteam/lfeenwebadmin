// Shapes of LFEENAdmin.API /api/app-runtime/*. URLs and queries use lowercase
// ("client", "host", "ios", "android"); JSON bodies use PascalCase enums.

import { AbstractControl, ValidationErrors } from '@angular/forms';

/** URL form of the apps this screen manages. */
export type ControlCenterApp = 'client' | 'host' | 'serviceapp' | 'driver';
/** URL form of the two platforms this screen manages (Web is never touched here). */
export type ControlCenterPlatform = 'android' | 'ios';

export type ApiApp = 'Client' | 'Host' | 'ServiceApp' | 'Driver';
export type ApiPlatform = 'Android' | 'Ios' | 'Web';

/**
 * Key order = the order of the app pickers and the summary cards.
 * Driver (TAS-3515) is mobile only and is never a theme target (see ThemeTargetApp).
 */
export const API_APP: Record<ControlCenterApp, ApiApp> = {
  client: 'Client',
  host: 'Host',
  serviceapp: 'ServiceApp',
  driver: 'Driver',
};

/** App picker shared by the updates and maintenance tabs. */
export const CONTROL_CENTER_APP_OPTIONS: { value: ControlCenterApp; labelKey: string }[] =
  (Object.keys(API_APP) as ControlCenterApp[]).map(value => ({ value, labelKey: `d3.controlCenter.apps.${API_APP[value]}` }));
export const API_PLATFORM: Record<ControlCenterPlatform, ApiPlatform> = { android: 'Android', ios: 'Ios' };

export type ControlCenterTab = 'maintenance' | 'updates' | 'themes' | 'alerts';

// ── Summary ───────────────────────────────────────────────────

export type PlatformRunStatus = 'Running' | 'UnderMaintenance' | 'MaintenanceScheduled';

/** One summary card: an app with its Android and iOS rows. */
export interface SummaryAppGroup {
  app: ApiApp;
  platforms: SummaryPlatform[];
}

export interface SummaryPlatform {
  app: ApiApp;
  platform: ApiPlatform;
  status: PlatformRunStatus;
  maintenanceStartsAtUtc: string | null;
  maintenanceEndsAtUtc: string | null;
  latestVersion: string | null;
  minSupportedVersion: string | null;
}

export interface ControlCenterSummary {
  platformsCount: number;
  underMaintenanceCount: number;
  liveThemesCount: number;
  scheduledThemesCount: number;
  pendingReviewThemesCount: number;
  lastUpdatedAtUtc: string | null;
  platforms: SummaryPlatform[];
}

// ── Themes ────────────────────────────────────────────────────

export type ThemeStatus = 'Live' | 'Scheduled' | 'PendingReview' | 'Inactive' | 'Expired';
export type ThemeReviewStatus = 'Approved' | 'PendingReview';
/** Request-side target; "All" comes back as `app: null`. */
export type ThemeTargetApp = 'Client' | 'Host' | 'All';

export interface ThemeColors {
  primary: string | null;
  secondary: string | null;
  accent: string | null;
  background: string | null;
  text: string | null;
}

export interface SeasonalTheme {
  id: string;
  key: string;
  nameAr: string;
  nameEn: string | null;
  /** null = every app. */
  app: ApiApp | null;
  colors: ThemeColors;
  bannerUrl: string | null;
  /** Inclusive Saudi days, "yyyy-MM-dd" — display these, never startsAtUtc/endsAtUtc. */
  startDate: string;
  endDate: string;
  startDateHijri: string | null;
  endDateHijri: string | null;
  isActive: boolean;
  status: ThemeStatus;
  reviewStatus: ThemeReviewStatus;
  templateId: string | null;
  updatedAtUtc: string | null;
}

/**
 * Create and partial update share this body: on PUT a missing/null field keeps its
 * value and "" clears an optional text field.
 */
export interface SaveThemeRequest {
  nameAr?: string;
  key?: string;
  app?: ThemeTargetApp;
  startDate?: string;
  endDate?: string;
  primaryColor?: string;
  secondaryColor?: string;
  bannerUrl?: string;
  isActive?: boolean;
}

// ── Releases & maintenance (one record per app + platform) ────

export type UpdatePolicy = 'Forced' | 'Optional';

export interface VersionImpactRow {
  version: string;
  installs: number;
  percent: number;
}

export interface VersionImpact {
  app: ApiApp;
  platform: ApiPlatform;
  minVersion: string;
  /** false = no install data yet — not "zero impact". */
  hasData: boolean;
  basedOnDay: string | null;
  totalInstalls: number;
  affectedInstalls: number;
  affectedPercent: number;
  affectedVersions: VersionImpactRow[];
}

export interface ReleaseConfig {
  /** null = this platform was never configured; the form starts empty. */
  id: string | null;
  app: ApiApp;
  platform: ApiPlatform;
  minSupportedVersion: string | null;
  latestVersion: string | null;
  storeUrl: string | null;
  updateMessageAr: string | null;
  updateMessageEn: string | null;
  /** true = "Forced" policy. */
  enforceMinVersionOnServer: boolean;
  isMaintenanceEnabled: boolean;
  /** Users are locked out right now (enabled and inside the window). */
  isMaintenanceActiveNow: boolean;
  maintenanceMessageAr: string | null;
  maintenanceMessageEn: string | null;
  maintenanceStartsAtUtc: string | null;
  maintenanceEndsAtUtc: string | null;
  updatedAtUtc: string | null;
  minVersionImpact: VersionImpact | null;
}

export interface SaveReleaseRequest {
  latestVersion?: string;
  minSupportedVersion?: string;
  updatePolicy?: UpdatePolicy;
  storeUrl?: string;
  updateMessageAr?: string;
  /** The API overwrites both messages on every save — always send it ("" clears). */
  updateMessageEn?: string;
}

/** "All" = Android + iOS only; the web is never affected. */
export type MaintenanceTarget = 'All' | 'Android' | 'Ios';

export interface SaveMaintenanceRequest {
  target: MaintenanceTarget;
  /** Required on purpose, so a partial body can never switch maintenance off by accident. */
  isEnabled: boolean;
  messageAr?: string;
  /** Read back as `maintenanceMessageEn`. Always sent: a missing field wipes the stored one. */
  messageEn?: string;
  /** ISO date-time with the +03:00 offset; null = start now. */
  startsAt?: string | null;
  /** ISO date-time with the +03:00 offset; null = until switched off. */
  endsAt?: string | null;
}

/** "dotted numeric" as the API puts it: 4.8.0, 2.4, 10.0.1.3 — 1 to 4 parts. */
export const VERSION_PATTERN = /^\d{1,10}(\.\d{1,10}){0,3}$/;

/** Server limits (AppVersion.TryParse): each part is an int32, the whole text ≤ 32 chars. */
const VERSION_MAX_LENGTH = 32;
const VERSION_PART_MAX = 2147483647;

/** Same rule as the server, so a version it would reject never leaves the form (BUG-3954). */
export function isValidVersion(value: string | null | undefined): boolean {
  const v = value ?? '';
  return v.length <= VERSION_MAX_LENGTH
    && VERSION_PATTERN.test(v)
    && v.split('.').every(part => Number(part) <= VERSION_PART_MAX);
}

/** Form validator: empty passes (Validators.required handles it); otherwise `{ pattern }` like Validators.pattern. */
export function versionValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value as string | null;
  if (value == null || value === '') return null;
  return isValidVersion(value) ? null : { pattern: true };
}

/** Negative when a < b. Missing parts count as 0, so 4.8 == 4.8.0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}
