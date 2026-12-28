import { allowedPage } from "@/lib/tenant/navigation"
import type { OrganizationRole } from "@/convex/tenant"

type Access = { hunter: boolean; gestao: boolean; enforced: boolean }

// UI only. Convex and the API independently authorize each operation.
export function billingNavigation(
  role: OrganizationRole,
  access: Access | undefined,
  visible: boolean,
  requestedBilling: boolean,
) {
  const managed = access?.enforced ?? visible
  const dashboard = !managed || access?.gestao === true
  const hunter = allowedPage(role, "branchhunter") && (!managed || access?.hunter === true)
  const owner = visible && role === "owner" && (managed || requestedBilling)
  const billing = owner && (requestedBilling || (!dashboard && !hunter))
  return { dashboard, hunter, owner, billing, restricted: requestedBilling && !owner }
}
