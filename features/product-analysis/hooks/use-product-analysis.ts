"use client"

import { useState, useCallback, useEffect } from "react"
import type { FullAnalysis } from "@/features/product-analysis/domain/types"

export type AnalysisPhase =
  | "idle"
  | "loading"
  | "success"
  | "partial"
  | "no_competitors"
  | "not_catalog"
  | "error"

export function useProductAnalysis(itemId: string | null, sourceInput?: string | null) {
  const [phase, setPhase] = useState<AnalysisPhase>("idle")
  const [data, setData] = useState<FullAnalysis | null>(null)
  const [error, setError] = useState<string | null>(null)

  const fetch_ = useCallback(async (id: string, source?: string | null) => {
    setPhase("loading")
    setError(null)
    setData(null)
    try {
      const params = new URLSearchParams({ ts: String(Date.now()) })
      if (source && source !== id) params.set("sourceUrl", source)

      const res = await fetch(`/api/ml/analysis/${encodeURIComponent(id)}?${params}`, {
        cache: "no-store",
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        setError(json.error ?? `HTTP ${res.status}`)
        setPhase("error")
        return
      }
      const analysis = json.data as FullAnalysis
      setData(analysis)
      setPhase(analysis.analysisStatus)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
      setPhase("error")
    }
  }, [])

  useEffect(() => {
    if (itemId) {
      queueMicrotask(() => {
        void fetch_(itemId, sourceInput)
      })
    } else {
      queueMicrotask(() => {
        setPhase("idle")
        setData(null)
        setError(null)
      })
    }
  }, [itemId, sourceInput, fetch_])

  const refresh = useCallback(() => {
    if (itemId) fetch_(itemId, sourceInput)
  }, [itemId, sourceInput, fetch_])

  return { phase, data, error, refresh }
}
