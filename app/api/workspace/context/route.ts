import { createHash } from "node:crypto"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { canUseHunter } from "@/lib/branch-hunter/access"
import { businessDay } from "@/lib/finance/payment-calendar"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

function profileKey(membershipId: string, organizationId: string) {
  if (![membershipId, organizationId].every((id) => typeof id === "string" && /^\S+$/.test(id)))
    return null
  return createHash("sha256")
    .update(JSON.stringify(["hunter-profile-v1", membershipId, organizationId]))
    .digest("hex")
}

async function popupDefaults(
  client: Awaited<ReturnType<typeof getConvexHttpClient>>,
  organizationId: Id<"organizations">,
  gestao: boolean,
) {
  if (!gestao) {
    const flexCost = await client.query(api.finance.getHunterFlexCost, { organizationId })
    return flexCost == null ? null : { taxRate: null, packaging: null, flexCost }
  }

  const entries = await client.query(api.finance.getMarketplaceCostDefaults, { organizationId })
  // The query returns the most recent start date first.
  const today = businessDay()
  const active = entries?.find((entry) => entry.validFrom <= today)
  if (!active) return null
  const { taxRate, packaging, flexCost } = active
  return { taxRate, packaging, flexCost }
}

export async function GET(request?: Request) {
  try {
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current) return jsonError("Selecione uma empresa.", 403)
    const organizationId = current.organization._id
    const { role, _id: membershipId } = current.membership
    const hunter = canUseHunter(current)
    const hunterProfile = hunter ? profileKey(membershipId, organizationId) : null
    const includeDefaults =
      hunterProfile &&
      (role === "owner" || role === "admin") &&
      request &&
      new URL(request.url).searchParams.get("hunter") === "popup"
    const defaults = includeDefaults
      ? await popupDefaults(client, organizationId, current.access.gestao === true).catch(
          () => null,
        )
      : undefined
    return jsonOk({
      organizationId,
      name: current.organization.name,
      role,
      access: { ...current.access, hunter },
      ...(hunterProfile ? { hunterProfile } : {}),
      ...(defaults !== undefined ? { defaults } : {}),
    })
  } catch {
    return jsonError("Entre na sua conta BranchCommerce.", 401)
  }
}
