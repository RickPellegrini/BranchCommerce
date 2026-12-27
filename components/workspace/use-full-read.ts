"use client"

import { useMemo } from "react"
import { useQueries } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

// useQueries keeps a failed subscription local and can recover on the next update.
// Never substitute an empty inventory or a successful "no alerts" for a query error.
export function useFullRead<K extends "alerts" | "dashboard">(
  key: K,
  organizationId: Id<"organizations">,
) {
  const queries = useMemo(
    () => ({ result: { query: api.full[key], args: { organizationId } } }),
    [key, organizationId],
  )
  const { result } = useQueries(queries)
  const failed = result instanceof Error
  const data: FunctionReturnType<(typeof api.full)[K]> | undefined = failed ? undefined : result
  return { data, failed }
}
