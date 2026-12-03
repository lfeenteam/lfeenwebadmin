import { HttpErrorResponse } from '@angular/common/http';

// Feature switches (TAS-2929): the admin turns the nine add-on features on or off for
// everyone. A switch-off only stops new use — whatever was started before it carries on.

export type FeatureSwitchStatusKey = 'Open' | 'Closed' | 'ServerNotReady';

export interface FeatureSwitch {
  key: string;
  nameAr?: string | null;
  nameEn?: string | null;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  /** What happens once it's switched off — shown in the confirmation. */
  offEffectAr?: string | null;
  offEffectEn?: string | null;
  /** The admin's decision (true when nobody has decided yet). */
  isEnabled: boolean;
  /** The server has the settings and keys the feature needs. */
  serverReady: boolean;
  /** Actually running now: isEnabled and serverReady. */
  isLive: boolean;
  statusKey?: FeatureSwitchStatusKey | string | null;
  statusAr?: string | null;
  statusEn?: string | null;
  changedAtUtc?: string | null;
  changedByAdminName?: string | null;
}

/** What is running on the feature right now, e.g. "Active codes: 12". */
export interface FeatureSwitchImpact {
  labelAr?: string | null;
  labelEn?: string | null;
  count: number;
}

export interface FeatureSwitchDetail extends FeatureSwitch {
  impact?: FeatureSwitchImpact[] | null;
}

export interface FeatureSwitchHistoryEntry {
  isEnabled: boolean;
  changedAtUtc?: string | null;
  changedByAdminName?: string | null;
  note?: string | null;
}

export interface FeatureSwitchUpdate {
  enabled: boolean;
  /** Required (true) to switch off; without it the API answers 409 FEATURE_SWITCH_CONFIRM_REQUIRED. */
  confirm?: boolean;
  note?: string | null;
}

export const FEATURE_SWITCH_PERMISSIONS = {
  view: 'featureswitches.view',
  manage: 'featureswitches.manage',
} as const;

export const FEATURE_SWITCH_NOTE_MAX = 500;
export const FEATURE_SWITCH_HISTORY_LIMIT = 20;

export const FEATURE_SWITCH_ERRORS = {
  notFound: 'FEATURE_SWITCH_NOT_FOUND',
  invalid: 'FEATURE_SWITCH_INVALID',
  confirmRequired: 'FEATURE_SWITCH_CONFIRM_REQUIRED',
  serverNotReady: 'FEATURE_SWITCH_SERVER_NOT_READY',
} as const;

/** How long a change takes to reach every server (the backend re-reads the table every 30 s). */
export const FEATURE_SWITCH_PROPAGATION_MS = 30_000;

export type FeatureGroupId = 'booking' | 'guests' | 'operations' | 'reports' | 'other';

/** Table sections, in screen order. A key the backend adds later lands in "other". */
export const FEATURE_GROUPS: { id: Exclude<FeatureGroupId, 'other'>; keys: readonly string[] }[] = [
  { id: 'booking', keys: ['directBooking', 'calendarSync', 'channelManager', 'partnerApi'] },
  { id: 'guests', keys: ['lastMinuteOffers', 'guestAddOns', 'listingScore'] },
  { id: 'operations', keys: ['workerGateKeys', 'qrLogin', 'demoLinks'] },
  { id: 'reports', keys: ['searchDemand'] },
];

/** Every known key in screen order; anything else goes last. */
export const FEATURE_SWITCH_ORDER: readonly string[] = FEATURE_GROUPS.flatMap(g => g.keys);

export interface FeatureGroup<T> {
  id: FeatureGroupId;
  items: T[];
}

/** The items split into the table's sections (empty sections left out), in screen order. */
export function groupFeatures<T extends { key: string }>(items: T[]): FeatureGroup<T>[] {
  const groups: FeatureGroup<T>[] = FEATURE_GROUPS.map(g => ({
    id: g.id,
    items: sortFeatures(items.filter(f => g.keys.includes(f.key))),
  }));
  const other = items.filter(f => !FEATURE_SWITCH_ORDER.includes(f.key));
  groups.push({ id: 'other', items: other });
  return groups.filter(g => g.items.length > 0);
}

/** The most recent admin change across all features, or null when nobody changed any. */
export function latestChange<T extends Pick<FeatureSwitch, 'changedAtUtc'>>(items: T[]): T | null {
  let best: T | null = null;
  let bestAt = -Infinity;
  for (const f of items) {
    const at = f.changedAtUtc ? Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(f.changedAtUtc) ? f.changedAtUtc : `${f.changedAtUtc}Z`) : NaN;
    if (!isNaN(at) && at > bestAt) {
      best = f;
      bestAt = at;
    }
  }
  return best;
}

const ICONS: Record<string, string> = {
  directBooking: 'ticket',
  calendarSync: 'calendar',
  channelManager: 'arrows-exchange',
  partnerApi: 'plug-connected',
  lastMinuteOffers: 'moon',
  searchDemand: 'map-search',
  workerGateKeys: 'key',
  qrLogin: 'qrcode',
  demoLinks: 'link',
  // Sent by the backend beyond the nine of TAS-2929; shown after them.
  listingScore: 'star',
  guestAddOns: 'shopping-bag',
};

export function featureIcon(key: string): string {
  return ICONS[key] ?? 'toggle-right';
}

/**
 * The status to show. Built from the flags rather than trusting statusKey alone, so a
 * reply without statusKey (or with an unknown one) still lands in one of the three states.
 */
export function featureStatus(f: Pick<FeatureSwitch, 'isEnabled' | 'serverReady' | 'statusKey'>): FeatureSwitchStatusKey {
  if (f.statusKey === 'Open' || f.statusKey === 'Closed' || f.statusKey === 'ServerNotReady') return f.statusKey;
  if (!f.isEnabled) return 'Closed';
  return f.serverReady ? 'Open' : 'ServerNotReady';
}

/**
 * Which action the row offers: "lock" while the admin's decision is on (even when the
 * server isn't ready — locking is always allowed), "unlock" while it is off.
 */
export function featureAction(f: Pick<FeatureSwitch, 'isEnabled'>): 'lock' | 'unlock' {
  return f.isEnabled ? 'lock' : 'unlock';
}

/** Unlocking a feature the server isn't ready for answers 409 — the button stays disabled. */
export function canUnlock(f: Pick<FeatureSwitch, 'isEnabled' | 'serverReady'>): boolean {
  return !f.isEnabled && !!f.serverReady;
}

export function sortFeatures<T extends { key: string }>(items: T[]): T[] {
  const rank = (key: string) => {
    const i = (FEATURE_SWITCH_ORDER as readonly string[]).indexOf(key);
    return i === -1 ? FEATURE_SWITCH_ORDER.length : i;
  };
  return [...items].sort((a, b) => rank(a.key) - rank(b.key));
}

/**
 * The Admin API passes eqamatik's body as is: `{ success, data }` around either the list
 * itself or `{ items }`. None of these DTOs has a "data" field, so it is safe to unwrap.
 */
export function unwrapData<T>(res: unknown): T {
  const body = res as { data?: unknown } | null;
  return (body && typeof body === 'object' && body.data != null ? body.data : res) as T;
}

export function unwrapList<T>(res: unknown): T[] {
  const data = unwrapData<unknown>(res);
  if (Array.isArray(data)) return data as T[];
  const items = (data as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? (items as T[]) : [];
}

/** Fills the fields the template relies on, whatever the reply left out. */
export function normalizeFeature<T extends FeatureSwitch>(f: T): T {
  const isEnabled = f.isEnabled !== false;
  const serverReady = f.serverReady !== false;
  return {
    ...f,
    isEnabled,
    serverReady,
    isLive: typeof f.isLive === 'boolean' ? f.isLive : isEnabled && serverReady,
  };
}

/** The API's own error code from a failed call (errorCode or code). */
export function featureErrorCode(err: HttpErrorResponse | null | undefined): string | null {
  const body = err?.error;
  if (!body || typeof body !== 'object') return null;
  return (body.errorCode ?? body.code ?? null) as string | null;
}

/** i18n key of a failed switch, or null for a transport / unknown error. */
export function featureErrorKey(err: HttpErrorResponse | null | undefined): string | null {
  const code = featureErrorCode(err);
  switch (code) {
    case FEATURE_SWITCH_ERRORS.notFound: return 'd3.featureSwitches.errors.notFound';
    case FEATURE_SWITCH_ERRORS.invalid: return 'd3.featureSwitches.errors.invalid';
    case FEATURE_SWITCH_ERRORS.confirmRequired: return 'd3.featureSwitches.errors.confirmRequired';
    case FEATURE_SWITCH_ERRORS.serverNotReady: return 'd3.featureSwitches.errors.serverNotReady';
  }
  if (err?.status === 403) return 'd3.featureSwitches.errors.forbidden';
  if (err?.status === 404) return 'd3.featureSwitches.errors.notFound';
  return null;
}

/** Arabic or English text with the other language as fallback. */
export function pickText(lang: string, ar?: string | null, en?: string | null): string {
  const first = lang === 'en' ? en : ar;
  const second = lang === 'en' ? ar : en;
  return (first?.trim() || second?.trim() || '');
}
