"use client"
import { useEffect } from "react"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

export function ProgressListener({
  organizationId,
  product,
  dashboard,
}: {
  organizationId: Id<"organizations">
  product: boolean
  dashboard: boolean
}) {
  const plan = useQuery(
    api.onboarding.mine,
    product && dashboard ? { organizationId } : "skip",
  )?.plan
  const visit = useMutation(api.onboarding.visit)
  const update = useMutation(api.onboarding.update)
  useEffect(() => {
    const record = () => {
      if (document.visibilityState === "visible")
        void visit({ organizationId, product }).catch(() => {})
    }
    record()
    document.addEventListener("visibilitychange", record)
    return () => document.removeEventListener("visibilitychange", record)
  }, [visit, organizationId, product])
  useEffect(() => {
    if (!product || !plan || plan === "mentoria") return
    const sent = new Set<string>()
    const mark = (step: string) => {
      if (sent.has(step)) return
      sent.add(step)
      void update({ organizationId, step, action: "done" }).catch(() => sent.delete(step))
    }
    const onTour = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (dashboard && detail?.organizationId === organizationId && detail?.page === "home")
        mark("tour")
    }
    window.addEventListener("branch:tour-complete", onTour)
    return () => window.removeEventListener("branch:tour-complete", onTour)
  }, [update, organizationId, product, dashboard, plan])
  return null
}
