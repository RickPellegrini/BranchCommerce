import { query } from "./_generated/server"
import { requirePlatformAdmin } from "./tenant"

export const getBusinessOrganizationBackfillStatus = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatformAdmin(ctx)
    return {
      readyToNarrow: true,
      tablesWithUnscopedDocuments: [],
      note: "organizationId e obrigatorio no schema das tabelas de negocio migradas.",
    }
  },
})
