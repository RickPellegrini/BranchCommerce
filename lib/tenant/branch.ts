export const BRANCH_ORGANIZATION_SLUG = "branch-commerce-hub"

export function getBranchOrganizationId() {
  const organizationId = process.env.BRANCH_ORGANIZATION_ID
  if (!organizationId) {
    throw new Error("BRANCH_ORGANIZATION_ID nao configurado.")
  }
  return organizationId
}
