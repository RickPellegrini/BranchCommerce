"use client"
import { useSyncExternalStore } from "react"
import { stockSyncStale } from "@/lib/mercadolivre/sync-health"

function subscribe(refresh: () => void) {
  const timer = window.setInterval(refresh, 30000)
  document.addEventListener("visibilitychange", refresh)
  return () => {
    window.clearInterval(timer)
    document.removeEventListener("visibilitychange", refresh)
  }
}

// A stopped worker no longer changes its Convex document. Keep the warning
// reactive on already-open tabs, without polling the backend or exposing IDs.
export function useStockSyncStale(since?: number) {
  return useSyncExternalStore(
    subscribe,
    () => stockSyncStale(since, Date.now()),
    () => false,
  )
}
