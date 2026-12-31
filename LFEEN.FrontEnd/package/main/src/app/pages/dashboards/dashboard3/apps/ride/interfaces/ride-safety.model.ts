import { RideTripDetail } from './ride-trips.model';

/**
 * TAS-3659: Lfeen Ride SOS reports for the admin (relay api/admin/ride/safety-incidents, TAS-3656).
 * View = RideSafety.View (list, details, live notification); acknowledge / resolve = RideSafety.Manage.
 */

/** open = waiting for the team · acknowledged = someone took it · resolved = closed. */
export type RideSafetyStatus = 'open' | 'acknowledged' | 'resolved';

/** The list's `status` filter. active = open + acknowledged (the server's default). */
export type RideSafetyFilter = 'active' | 'open' | 'acknowledged' | 'resolved' | 'all';
export const RIDE_SAFETY_FILTERS: readonly RideSafetyFilter[] = ['all', 'active', 'open', 'acknowledged', 'resolved'];

/** The keys the close accepts (the details also send them in `outcomes`). */
export const RIDE_SAFETY_OUTCOMES = ['false_alarm', 'handled_by_support', 'emergency_services_called', 'trip_ended', 'other'] as const;

export const RIDE_SAFETY_RULES = {
  /** The close note is required, up to 1000 characters. */
  noteMax: 1000,
  pageSize: 20,
  /**
   * After this long without an acknowledgement the server flags the report (UNACKNOWLEDGED). The
   * relay doesn't send the setting (RideSafety__UnacknowledgedWarningMinutes), so its default is used.
   */
  unacknowledgedMinutes: 5,
} as const;

export interface RideSafetyIncident {
  incidentId: string;
  tripId: string;
  statusKey: RideSafetyStatus;
  /** rider | driver */
  reporterRole: string;
  reporterName: string;
  tripStatusAtReport: string | null;
  reportedAtUtc: string | null;
  lastPressedAtUtc: string | null;
  pressCount: number;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  locationRecordedAtUtc: string | null;
  /** reporter (the phone) | driver_last_point (the captain's last point) */
  locationSource: string | null;
  acknowledgedAtUtc: string | null;
  acknowledgedBy: string | null;
  resolvedAtUtc: string | null;
  resolvedBy: string | null;
  outcome: string | null;
  alertsSent: number;
  nextAlertAtUtc: string | null;
  lastAlertError: string | null;
}

/** Counted over every report, whatever the filter. */
export interface RideSafetyCounts {
  open: number;
  acknowledged: number;
  oldestOpenReportedAtUtc: string | null;
}

export interface RideSafetyPage {
  items: RideSafetyIncident[];
  counts: RideSafetyCounts;
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

/**
 * One line of the report's history. kind: reported · pressed_again · alert_sent · escalated ·
 * alert_failed · acknowledged · resolved (note = the close note, free text; the outcome is on the
 * report) · information_added (note = what the reporter wrote) · trip_ended_by_driver (note = the
 * reason key) · crash_detected · reporter_safe · reopened (note = the emergency reason key) ·
 * alerts_closed. actor: rider · driver · system · admin.
 */
export interface RideSafetyEvent {
  kind: string;
  actor: string | null;
  note: string | null;
  occurredAtUtc: string | null;
}

export interface RideSafetyDetail {
  incident: RideSafetyIncident;
  resolutionNote: string | null;
  canAcknowledge: boolean;
  canResolve: boolean;
  events: RideSafetyEvent[];
  outcomes: string[];
  /** The trip as the trips page reads it (TAS-3596); null when the relay sends none. */
  trip: RideTripDetail | null;
}
