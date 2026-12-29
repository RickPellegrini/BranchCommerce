// This is a visual preference only. Prices and entitlement always come from the server.
import type { Plan } from "@/components/billing/shared"
const key = "branch:plan:v1"
function valid(value: unknown): value is Plan {
  return value === "hunter" || value === "gestao" || value === "mentoria"
}
function queryPlan() {
  const params = new URLSearchParams(window.location.search)
  const field = params.get("plano") ?? params.get("plan")
  return valid(field) ? field : undefined
}
export function rememberPlan() {
  try {
    const plan = queryPlan()
    if (plan) sessionStorage.setItem(key, JSON.stringify({ plan, at: Date.now() }))
  } catch {}
}
export function clearIntent() {
  try {
    sessionStorage.removeItem(key)
  } catch {}
}
export function planIntent(): Plan | undefined {
  try {
    const plan = queryPlan()
    if (plan) return plan
    const item = JSON.parse(sessionStorage.getItem(key) ?? "null")
    if (item && valid(item.plan) && Date.now() - item.at >= 0 && Date.now() - item.at < 3600000)
      return item.plan
  } catch {}
  return undefined
}
