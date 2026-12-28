import type { OrganizationRole } from "@/convex/tenant"
import { allowedPage } from "@/lib/tenant/navigation"

type Company = {
  membership: { role: OrganizationRole }
  access: { hunter: boolean; gestao: boolean }
}

// The extension and its direct API calls use the same permission as the ZIP.
// Finance may request a freight quote on the management dashboard.
export function canUseHunter(current: Company, sharedWithDashboard = false) {
  if (!current.access?.hunter) return false
  const role = current.membership.role
  return (
    allowedPage(role, "branchhunter") ||
    (sharedWithDashboard && current.access.gestao && role === "finance")
  )
}
