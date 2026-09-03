import type { Id } from "./_generated/dataModel"

export function getBranchOrganizationId() {
  const organizationId = process.env.BRANCH_ORGANIZATION_ID
  return organizationId ? (organizationId as Id<"organizations">) : null
}

export function requireBranchOrganizationId() {
  const organizationId = getBranchOrganizationId()
  if (!organizationId) {
    throw new Error("BRANCH_ORGANIZATION_ID nao configurado no Convex.")
  }
  return organizationId
}
