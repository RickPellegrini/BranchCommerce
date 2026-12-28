import { api } from "@/convex/_generated/api"
import { hasOrgPermission } from "@/convex/tenant"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { getValidMlConnection } from "./storage"

// A request can confirm the current organization but cannot select it.
export async function marketplaceAccess(requested?: string | null) {
  const client = await getConvexHttpClient({ requireAuth: true })
  const current = await client.query(api.organizations.getCurrent, {})
  if (
    !current?.access?.gestao ||
    !current.membership?.role ||
    (requested !== undefined && requested !== current.organization._id) ||
    !hasOrgPermission(current.membership.role, "marketplace:view")
  )
    return null
  const organizationId = current.organization._id
  return {
    client,
    organizationId,
    reports: hasOrgPermission(current.membership.role, "reports:view"),
    manageIntegrations: hasOrgPermission(current.membership.role, "integrations:manage"),
    async stillCurrent() {
      // Provider calls may span several pages and outlive a role or organization change.
      const latest = await client.query(api.organizations.getCurrent, {})
      return (
        latest?.access?.gestao === true &&
        latest.organization._id === organizationId &&
        latest.membership.authUserId === current.membership.authUserId &&
        latest.membership.role === current.membership.role
      )
    },
  }
}

// Legacy reports contain payment, fee and sales details. The operational views
// use workspace-orders and workspace-listings, with separate field projections.
export async function marketplaceReportConnection() {
  const userId = await requireAuthenticatedAppUserId()
  const access = await marketplaceAccess()
  if (!access?.reports) return null
  const connection = await getValidMlConnection(userId, access.organizationId)
  return { connection, stillCurrent: access.stillCurrent }
}
