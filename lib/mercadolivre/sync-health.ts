// Two missing 15-minute reconciliation cycles warrant an admin alert.
export const missedStockCycles = 30 * 60 * 1000
export function stockSyncStale(since: number | undefined, now: number) {
  return since !== undefined && now - since >= missedStockCycles
}
