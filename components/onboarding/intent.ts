// Only a display preference. Checkout always requires a separate choice by the owner.
import type { Plan } from "@/components/billing/shared"

const key = "branch:plan:v1"
const lifetime = 60 * 60 * 1000

function valid(value: unknown): value is Plan {
  return value === "hunter" || value === "gestao" || value === "mentoria"
}

// Clerk can omit the plan during verification or a redirect. Only absence can
// inherit the current tab's preference. Reject duplicate keys, including aliases.
type PlanQuery = Pick<URLSearchParams, "get" | "getAll">
function queryPlan(
  params: PlanQuery = new URLSearchParams(window.location.search),
): Plan | null | undefined {
  const values = [...params.getAll("plano"), ...params.getAll("plan")]
  if (!values.length) return params.get("switch_account") === "1" ? null : undefined
  return values.length === 1 && valid(values[0]) ? values[0] : null
}

export function clearIntent() {
  try {
    sessionStorage.removeItem(key)
  } catch {}
}

export function rememberPlan(params?: PlanQuery) {
  if (typeof window === "undefined") return
  const plan = queryPlan(params)
  if (plan === undefined) return
  if (plan === null) return clearIntent()
  try {
    sessionStorage.setItem(key, JSON.stringify({ plan, at: Date.now() }))
  } catch {
    // A failed replacement must not resurrect a different choice after login.
    clearIntent()
  }
}

export function planIntent(params?: PlanQuery): Plan | undefined {
  if (typeof window === "undefined") return
  const explicit = queryPlan(params)
  if (explicit !== undefined) return explicit ?? undefined
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? "null")
    if (!valid(item?.plan) || !Number.isSafeInteger(item.at) || item.at <= 0) return
    const age = Date.now() - item.at
    if (age >= 0 && age < lifetime) return item.plan
  } catch {}
  return undefined
}
