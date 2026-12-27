/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { it, expect } from "vitest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { openTask, requireApproved, bindFile } from "./ops"
import { privateFileUrl } from "./privateFiles"
import { allowedPage, landing } from "../lib/tenant/navigation"
import schema from "./schema"
const modules = import.meta.glob("./**/*.ts")
async function fixture() {
  const t = convexTest(schema, modules)
  const identify = (subject: string) =>
    t.withIdentity({
      subject,
      email: subject + "@example.test",
      issuer: "https://issuer.example.test",
      emailVerified: true,
    })
  const owner = identify("owner"),
    stranger = identify("outsider")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Local" })
  const other = await stranger.mutation(api.organizations.createOwned, { name: "Remote" })
  async function invite(role: "admin" | "finance" | "stock" | "purchasing" | "viewer") {
    const client = identify(role)
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      role,
      email: role + "@example.test",
    })
    await client.mutation(api.organizations.acceptPendingInvitations, {})
    await client.mutation(api.organizations.setActive, { organizationId })
    return client
  }
  const who = {
    organizationId,
    authUserId: (await owner.query(api.organizations.getCurrent, {}))!.membership.authUserId,
  }
  const key = { organizationId }
  const create = (kind: "payment" | "reimbursement" | "adjustment") =>
    t.run((ctx) =>
      openTask(ctx, who, {
        area: kind === "adjustment" ? "stock" : "finance",
        kind,
        title: kind,
        amountCents: 3200,
        detail: "privado",
        ref: "r1",
      }),
    )
  return { owner, stranger, other, t, who, invite, key, organizationId, create }
}
it("vincula autorização à empresa, versão e referência, sem criar saída no caixa", async () => {
  const { owner, stranger, t, who, invite, key, create } = await fixture()
  const id = await create("payment")
  const admin = await invite("admin"),
    finance = await invite("finance")
  const a = { ...key, id, action: "approve" as const, version: 1 }
  await expect(stranger.mutation(api.ops.decide, a)).rejects.toThrow()
  await expect(finance.mutation(api.ops.decide, a)).rejects.toThrow()
  await expect(t.run((ctx) => requireApproved(ctx, who, id, "r1"))).rejects.toThrow()
  const done = await Promise.allSettled([
    owner.mutation(api.ops.decide, a),
    admin.mutation(api.ops.decide, a),
  ])
  expect(done.filter((d) => d.status === "fulfilled")).toHaveLength(1)
  await expect(t.run((ctx) => requireApproved(ctx, who, id, "wrong"))).rejects.toThrow()
  expect((await t.run((ctx) => requireApproved(ctx, who, id, "r1"))).status).toBe("approved")
  expect(await t.run((ctx) => ctx.db.query("transactions").collect())).toHaveLength(0)
  expect(await owner.query(api.ops.events, { ...key, id })).toHaveLength(2)
})
it("outro administrador precisa aprovar reembolso do titular", async () => {
  const { owner, invite, key, create } = await fixture()
  const admin = await invite("admin")
  const id = await create("reimbursement")
  const a = { ...key, id, action: "approve" as const, version: 1 }
  await expect(owner.mutation(api.ops.decide, a)).rejects.toThrow("Outro administrador")
  await admin.mutation(api.ops.decide, a)
  expect((await owner.query(api.ops.queue, key)).rows[0].status).toBe("approved")
})
it("exibe recontagem sem expor pagamento, anexos restritos ou histórico de outra empresa", async () => {
  const { owner, invite, key, create, stranger } = await fixture()
  const stock = await invite("stock"),
    buy = await invite("purchasing")
  const pay = await create("payment"),
    id = await create("adjustment")
  await expect(stranger.query(api.ops.queue, key)).rejects.toThrow()
  await expect(stock.query(api.ops.events, { ...key, id: pay })).rejects.toThrow()
  expect((await buy.query(api.ops.queue, key)).rows).toHaveLength(0)
  const list = await stock.query(api.ops.queue, key)
  expect(list.rows).toHaveLength(1)
  for (const k of ["files", "amountCents", "detail"]) expect(list.rows[0]).not.toHaveProperty(k)
  await owner.mutation(api.ops.decide, {
    ...key,
    id,
    version: 1,
    action: "request",
    reason: "Conte de novo",
  })
  await stock.mutation(api.ops.respond, { ...key, id, version: 2, message: "Conferido" })
  await owner.mutation(api.ops.decide, {
    ...key,
    id,
    version: 3,
    action: "resolve",
    reason: "Certo",
  })
  expect((await stock.query(api.ops.queue, { ...key, history: true })).rows[0].status).toBe(
    "closed",
  )
})
it("isola upload de NF, vínculo e leitura por perfil até revogação", async () => {
  const { invite, t, organizationId, owner, stranger } = await fixture()
  const stock = await invite("stock"),
    finance = await invite("finance")
  const user = (await stock.query(api.organizations.getCurrent, {}))!.membership.authUserId
  const options = {
    method: "POST",
    headers: { "x-file-org": organizationId, "x-file-name": "nota.pdf", "x-file-kind": "invoice" },
    body: "%PDF-1.7",
  }
  expect((await stock.fetch("/api/files", { ...options, body: "falso" })).status).toBe(400)
  expect((await stranger.fetch("/api/files", options)).ok).toBe(false)
  expect(
    (
      await stock.fetch("/api/files", {
        ...options,
        headers: { ...options.headers, "x-file-kind": "statement" },
      })
    ).ok,
  ).toBe(false)
  const response = await stock.fetch("/api/files", options)
  expect(response.status).toBe(200)
  const { id } = (await response.json()) as { id: Id<"opsFiles"> }
  const url = privateFileUrl("operations", organizationId, id)
  expect((await finance.fetch(url)).status).toBe(404)
  const attach = () =>
    t.run((ctx) =>
      bindFile(ctx, { organizationId, authUserId: user }, id, "receipt:1", undefined, "invoice"),
    )
  await attach()
  await expect(attach()).rejects.toThrow()
  expect((await stock.fetch(url)).status).toBe(404)
  expect((await stranger.fetch(url)).status).toBe(404)
  expect((await finance.fetch(url)).status).toBe(200)
  const memberId = (await finance.query(api.organizations.getCurrent, {}))!.membership._id
  await owner.mutation(api.organizations.updateMemberRole, { memberId, role: "viewer" })
  expect((await finance.fetch(url)).status).toBe(404)
})
it("configura dias de alerta e revisão de ajustes apenas com permissão administrativa", async () => {
  const { invite, owner, key } = await fixture()
  const finance = await invite("finance")
  const args = { ...key, reviewAdjustments: false, alertDays: [1, 1, 3] }
  await expect(finance.mutation(api.ops.configure, args)).rejects.toThrow()
  await expect(owner.mutation(api.ops.configure, { ...args, alertDays: [8] })).rejects.toThrow()
  await owner.mutation(api.ops.configure, args)
  expect(await finance.query(api.ops.preferences, key)).toEqual({
    reviewAdjustments: false,
    alertDays: [1, 3],
  })
})
it("abre a área de trabalho de cada perfil e restringe os menus", () => {
  expect(landing("stock")).toBe("stock")
  expect(landing("purchasing")).toBe("suppliers")
  for (const role of ["stock", "purchasing"] as const) {
    expect(allowedPage(role, "receipts")).toBe(true)
    expect(allowedPage(role, "finance")).toBe(false)
    expect(allowedPage(role, "files")).toBe(false)
  }
  expect(allowedPage("purchasing", "stock")).toBe(false)
  expect(allowedPage("stock", "purchases")).toBe(false)
})
