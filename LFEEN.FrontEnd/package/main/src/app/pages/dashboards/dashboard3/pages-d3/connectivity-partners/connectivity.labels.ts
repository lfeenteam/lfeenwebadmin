import { PartnerStatus } from '../../interfaces/connectivity.model';

// Badge colours (spec, screen 1): Sandbox gray, Certified blue, Live green, Suspended red.
export const PARTNER_STATUS_TONES: Record<PartnerStatus, string> = {
  Sandbox: 'tone-gray',
  Certified: 'tone-blue',
  Live: 'tone-green',
  Suspended: 'tone-red',
};

export const ISSUE_SEVERITY_TONES: Record<string, string> = {
  Low: 'tone-gray',
  Medium: 'tone-amber',
  High: 'tone-orange',
  Critical: 'tone-red',
};

export const ISSUE_STATUS_TONES: Record<string, string> = {
  Open: 'tone-red',
  InProgress: 'tone-amber',
  Resolved: 'tone-green',
  Dismissed: 'tone-gray',
};

export const CONNECTION_STATUS_TONES: Record<string, string> = {
  Active: 'tone-green',
  Shadow: 'tone-violet',
  Paused: 'tone-amber',
  // Set by the server (never offered in the status menu) — shown, not chosen (BUG-3635).
  Disconnected: 'tone-red',
};

/** CALENDAR_FEED_* → one of the spec's five reasons (d3.connect.feedErrors.*). */
export function feedErrorGroup(code: string | null | undefined): string | null {
  switch (code) {
    case null:
    case undefined:
    case '':
      return null;
    case 'CALENDAR_FEED_UNREACHABLE':
    case 'CALENDAR_FEED_TIMEOUT':
    case 'CALENDAR_FEED_SERVER_ERROR':
      return 'unreachable';
    case 'CALENDAR_FEED_LINK_GONE':
    case 'CALENDAR_FEED_FORBIDDEN':
      return 'gone';
    case 'CALENDAR_FEED_NOT_ICAL':
      return 'notIcal';
    case 'CALENDAR_FEED_TOO_LARGE':
    case 'CALENDAR_FEED_TOO_MANY_EVENTS':
    case 'CALENDAR_FEED_TOO_MANY_REDIRECTS':
      return 'tooLarge';
    case 'CALENDAR_FEED_READ_ERROR':
      return 'readError';
    case 'CALENDAR_FEED_ADDRESS_NOT_ALLOWED':
      return 'addressNotAllowed';
    default:
      return 'other';
  }
}
