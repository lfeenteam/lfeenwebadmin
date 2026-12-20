/**
 * Design sample data for the Lfeen Ride dashboard. No Ride admin endpoint exists yet;
 * replace this file with an API service once it does. The page says it shows sample data.
 */
export type Tone = 'success' | 'danger' | 'warning' | 'neutral';

export interface RideKpi {
  labelKey: string;
  icon: string;
  value: string;
  delta: string;
  deltaTone: Tone;
  compareKey: string;
}

export interface RideDecision {
  key: 'sos' | 'approvals' | 'settlements';
  severity: 'critical' | 'warning';
  icon: string;
  /** Ride page the action opens (segment under /d3/ride). */
  slug: string;
  params: Record<string, string | number>;
}

export interface RideTrip {
  id: string;
  rider: string;
  captain: string | null;
  pricing: 'fixed' | 'offer';
  fare: string;
  status: 'active' | 'completed' | 'searching' | 'sos';
  time: string;
}

export const RIDE_KPIS: RideKpi[] = [
  { labelKey: 'commission', icon: 'cash', value: '18,420', delta: '+5.2%', deltaTone: 'success', compareKey: 'vsYesterday' },
  { labelKey: 'completedTrips', icon: 'check', value: '2,846', delta: '+8.4%', deltaTone: 'success', compareKey: 'vsYesterday' },
  { labelKey: 'onlineCaptains', icon: 'user', value: '418', delta: '+12%', deltaTone: 'success', compareKey: 'vsSameTime' },
  { labelKey: 'cancelRate', icon: 'x', value: '6.2%', delta: '-1.1', deltaTone: 'success', compareKey: 'vsYesterday' },
];

export const RIDE_DECISIONS: RideDecision[] = [
  { key: 'sos', severity: 'critical', icon: 'shield-exclamation', slug: 'sos', params: { trip: 'LF-R-88214', minutes: 3 } },
  { key: 'approvals', severity: 'warning', icon: 'alert-triangle', slug: 'approvals', params: { count: 32, expiring: 6 } },
  { key: 'settlements', severity: 'warning', icon: 'alert-triangle', slug: 'settlements', params: { count: 14 } },
];

export const RIDE_TRIPS: RideTrip[] = [
  { id: 'LF-R-88231', rider: 'نورة السبيعي', captain: 'خالد العتيبي', pricing: 'fixed', fare: '32.00', status: 'active', time: '10:42' },
  { id: 'LF-R-88229', rider: 'فهد الدوسري', captain: 'سارة القحطاني', pricing: 'offer', fare: '30.00', status: 'completed', time: '10:38' },
  { id: 'LF-R-88226', rider: 'ريم الحربي', captain: null, pricing: 'fixed', fare: '45.00', status: 'searching', time: '10:36' },
  { id: 'LF-R-88214', rider: 'عبدالله الزهراني', captain: 'ماجد الشهري', pricing: 'fixed', fare: '58.00', status: 'sos', time: '10:21' },
];
