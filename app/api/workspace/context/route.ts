import { canUseHunter } from "@/lib/branch-hunter/access"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

export async function GET() {
  try {
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current) return jsonError("Selecione uma empresa.", 403)
    return jsonOk({
      organizationId: current.organization._id,
      name: current.organization.name,
      role: current.membership.role,
      access: { ...current.access, hunter: canUseHunter(current) },
    })
  } catch {
    return jsonError("Entre na sua conta BranchCommerce.", 401)
  }
}
