import * as signalR from '@microsoft/signalr';

// BUG-4027: the library default ([0, 2s, 10s, 30s]) gives up after ~42s, so a sleeping
// laptop, a Wi-Fi/VPN switch or a server restart left the hubs dead until a reload.
const RETRY_DELAYS_MS = [0, 2_000, 5_000, 10_000];
const MAX_RETRY_DELAY_MS = 30_000;

/** Delay before the given (0-based) retry: quick at first, then every 30s for as long as it takes. */
export function hubRetryDelay(attempt: number): number {
  return RETRY_DELAYS_MS[attempt] ?? MAX_RETRY_DELAY_MS;
}

/** Automatic-reconnect policy that never gives up (never returns null). */
export const ENDLESS_HUB_RETRY: signalR.IRetryPolicy = {
  nextRetryDelayInMilliseconds: ctx => hubRetryDelay(ctx.previousRetryCount),
};
