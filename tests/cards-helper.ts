import type { TestConvex } from "convex-test"
import type schema from "../convex/schema"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
type Client = ReturnType<TestConvex<typeof schema>["withIdentity"]>
type Org = Id<"organizations">
export const sampleFile = (
  user: Client,
  organizationId: Org,
  kind: "invoice" | "proof" | "statement" = "proof",
) =>
  user.run(async (ctx) =>
    ctx.db.insert("opsFiles", {
      organizationId,
      kind,
      name: "exemplo.pdf",
      author: (await ctx.auth.getUserIdentity())!.tokenIdentifier,
      size: 4,
      storageId: await ctx.storage.store(new Blob(["test"], { type: "application/pdf" })),
    }),
  )
export async function approved(
  user: Client,
  args: {
    organizationId: Org
    billId: Id<"bills">
    recordCash: boolean
    paidOn: string
    expectedUpdatedAt?: number
    installmentIds?: Id<"transactions">[]
  },
) {
  const { organizationId, billId, installmentIds } = args
  const version = () => user.run(async (ctx) => (await ctx.db.get(billId))!.updatedAt)
  const id = await user.mutation(api.payables.submit, {
    organizationId,
    billId,
    expectedUpdatedAt: await version(),
    installmentIds,
    account: "Conta da empresa",
    payee: "Banco",
    agendaOnly: !args.recordCash,
  })
  await user.mutation(api.ops.decide, { organizationId, id, version: 1, action: "approve" })
  return {
    ...args,
    expectedUpdatedAt: await version(),
    proof: await sampleFile(user, organizationId),
  }
}
