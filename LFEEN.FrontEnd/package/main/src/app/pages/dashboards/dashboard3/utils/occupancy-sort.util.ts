/**
 * BUG-3913: highest `occupancyPercent` first. Only for a list merged on our side from complete
 * server lists (the pending-changes tabs, which take two statuses); every other list comes
 * already ordered from the API (`sortBy=occupancy`). Stable, so equal values keep the
 * server's order (most recently updated first).
 */
export function sortByOccupancy<T extends { occupancyPercent?: number | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => (Number(b.occupancyPercent) || 0) - (Number(a.occupancyPercent) || 0));
}
