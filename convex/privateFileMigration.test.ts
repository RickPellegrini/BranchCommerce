/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { prepareOne, verifyOne } from "./privateFileMigration"
import { privateFileUrl } from "./privateFiles"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const migration = internal.privateFileMigration
const confirmation = "CONFERI_A_COPIA_E_AUTORIZO_REVOGAR_O_ORIGINAL" as const
const tables = ["administrativeDocuments", "transactionAttachments", "transactionReturns"] as const

afterEach(() => {
  vi.useRealTimers()
})

async function fixture() {
  vi.useFakeTimers({ toFake: ["Date"] })
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "one", issuer: "https://local.test" })
  const other = t.withIdentity({ subject: "two", issuer: "https://local.test" })
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "One" })
  const otherOrg = await other.mutation(api.organizations.createOwned, { name: "Two" })
  const store = (str: string) =>
    t.run((ctx) => ctx.storage.store(new Blob([str], { type: "application/pdf" })))
  const doc = {
    organizationId,
    storageId: await store("first"),
    title: "Test",
    fileName: "a.pdf",
    fileType: "application/pdf",
    fileSize: 5,
    category: "Contratos",
  }
  const documentId = await owner.mutation(api.administrativeDocuments.registerDocument, doc)
  const categoryId = await owner.mutation(api.finance.addCategory, {
    organizationId,
    name: "Expense",
    kind: "expense",
  })
  const transactionId = await owner.mutation(api.finance.addTransaction, {
    organizationId,
    categoryId,
    date: "2026-01-10",
    kind: "expense",
    description: "Test",
    amount: 5,
  })
  const proofId = await store("proof")
  const attachmentId = await owner.mutation(api.finance.registerTransactionAttachment, {
    organizationId,
    transactionId,
    storageId: proofId,
    fileName: "a.pdf",
    byteSize: 5,
    mimeType: "application/pdf",
  })
  const refundId = await store("refund")
  await owner.mutation(api.finance.startReturnForTransaction, {
    organizationId,
    sourceTransactionId: transactionId,
    reason: "other",
    creditAmount: 5,
    note: "",
    proofStorageId: refundId,
    proofFileName: "b.pdf",
  })
  vi.advanceTimersByTime(2000)
  const scope = { organizationId, beforeMs: Date.now() }
  const list = (table: (typeof tables)[number], numItems = 10, cursor: string | null = null) =>
    t.query(migration.inventory, { ...scope, table, paginationOpts: { numItems, cursor } })
  const target = async (table: (typeof tables)[number]) => {
    const [item] = (await list(table)).page
    if (!item.expectedSha256) throw Error("Sem arquivo elegível")
    return { ...scope, rowId: item.rowId, expectedSha256: item.expectedSha256 }
  }
  // convex-test 0.0.48 exposes blob reads/writes through t.run only.
  // Exercise the identical handlers with the in-memory transactional storage.
  type Target = Awaited<ReturnType<typeof target>>
  const prepare = (args: Target) => t.run((ctx) => prepareOne(ctx, args))
  const verify = (args: Target) => t.run((ctx) => verifyOne(ctx, args))
  const read = (id: Id<"_storage">) =>
    t.run(async (ctx) => (await ctx.storage.get(id))?.text() ?? null)
  return {
    t,
    owner,
    other,
    scope,
    otherOrg,
    doc,
    documentId,
    attachmentId,
    transactionId,
    proofId,
    refundId,
    list,
    store,
    target,
    prepare,
    verify,
    read,
  }
}

it("pagina apenas a empresa e a janela selecionadas sem publicar identificadores do storage", async () => {
  const { t, scope, doc, store, owner, other, otherOrg, list } = await fixture()
  await other.mutation(api.administrativeDocuments.registerDocument, {
    ...doc,
    organizationId: otherOrg,
    storageId: await store("other"),
  })
  await owner.mutation(api.administrativeDocuments.registerDocument, {
    ...doc,
    storageId: await store("later"),
  })
  expect((await list("administrativeDocuments")).page).toHaveLength(1)
  vi.advanceTimersByTime(2000)
  scope.beforeMs = Date.now()
  const first = await list("administrativeDocuments", 1)
  const second = await list("administrativeDocuments", 1, first.continueCursor)
  expect(first.isDone).toBe(false)
  expect(second.isDone).toBe(true)
  expect(first.page[0].rowId).not.toBe(second.page[0].rowId)
  expect(JSON.stringify(first)).not.toContain(doc.storageId)
  expect(await t.run((ctx) => ctx.db.query("privateFileRotations").first())).toBeNull()
  await expect(list("administrativeDocuments", 21)).rejects.toThrow(/20/)
})

it("migra documento, comprovante e devolução de forma idempotente, mantendo os registros de negócio", async () => {
  const {
    t,
    owner,
    scope,
    doc,
    documentId,
    proofId,
    attachmentId,
    refundId,
    list,
    target,
    prepare,
    verify,
    read,
  } = await fixture()
  const ids = [doc.storageId, proofId, refundId]
  const content = ["first", "proof", "refund"]
  for (const [i, table] of tables.entries()) {
    const args = await target(table)
    expect((await prepare(args)).state).toBe("prepared")
    expect((await prepare(args)).state).toBe("prepared")
    const receipt = await verify(args)
    expect(await verify(args)).toEqual(receipt)
    const reviewed = { ...args, ...receipt, confirmation }
    expect(await read(ids[i])).toBe(content[i])
    expect((await t.mutation(migration.finalize, reviewed)).state).toBe("revoked")
    expect((await t.mutation(migration.finalize, reviewed)).state).toBe("revoked")
    expect((await prepare(args)).state).toBe("revoked")
    expect(await verify(args)).toEqual(receipt)
    expect((await list(table)).page[0].state).toBe("revoked")
    const ledger = await t.run((ctx) => ctx.db.get(receipt.rotationId))
    expect(ledger?.generation).toBe(1)
    expect(await read(ids[i])).toBeNull()
    expect(await read(ledger!.replacement)).toBe(content[i])
  }
  expect(
    await (
      await owner.fetch(privateFileUrl("administrative", scope.organizationId, documentId))
    ).text(),
  ).toBe("first")
  expect(
    await (
      await owner.fetch(privateFileUrl("payment_proof", scope.organizationId, attachmentId))
    ).text(),
  ).toBe("proof")
  const data = await owner.query(api.finance.getDashboardData, {
    organizationId: scope.organizationId,
  })
  expect(data.transactionReturns[0].hasProof).toBe(true)
  expect(data.transactions).toHaveLength(2)
})

it("recupera cópia ausente e exige nova conferência e consentimento individual", async () => {
  const { t, doc, owner, otherOrg, other, target, prepare, verify, read } = await fixture()
  const args = await target("administrativeDocuments")
  await expect(prepare({ ...args, organizationId: otherOrg })).rejects.toThrow()
  await expect(prepare({ ...args, expectedSha256: "changed" })).rejects.toThrow()
  await prepare(args)
  const staged = await t.run((ctx) => ctx.db.query("privateFileRotations").unique())
  if (!staged) throw Error("Missing stage")
  await expect(
    other.mutation(api.administrativeDocuments.registerDocument, {
      ...doc,
      organizationId: otherOrg,
      storageId: staged.replacement,
    }),
  ).rejects.toThrow(/Arquivo/)
  await expect(
    t.mutation(migration.finalize, {
      ...args,
      rotationId: staged._id,
      bytes: staged.bytes,
      generation: 1,
      confirmation,
    }),
  ).rejects.toThrow(/Conferência/)
  const previous = { ...args, ...(await verify(args)), confirmation }
  await t.run((ctx) => ctx.storage.delete(staged.replacement))
  await expect(t.mutation(migration.finalize, previous)).rejects.toThrow()
  expect(await read(doc.storageId)).toBe("first")
  await prepare(args)
  const receipt = await verify(args)
  expect(receipt.generation).toBe(2)
  await expect(t.mutation(migration.finalize, previous)).rejects.toThrow(/Conferência/)
  await expect(
    t.mutation(migration.finalize, {
      ...args,
      ...receipt,
      confirmation: "" as typeof confirmation,
    }),
  ).rejects.toThrow()
  expect(await read(doc.storageId)).toBe("first")
  await t.mutation(migration.finalize, { ...args, ...receipt, confirmation })
  expect(await read(doc.storageId)).toBeNull()
  expect(await owner.query(api.administrativeDocuments.listDocuments, {})).toHaveLength(2)
})

it("preserva originais de referências compartilhadas, órfãs e alteradas após revisão", async () => {
  const {
    t,
    otherOrg,
    doc,
    scope,
    transactionId,
    proofId,
    refundId,
    prepare,
    verify,
    target,
    list,
    read,
  } = await fixture()
  const args = await target("administrativeDocuments")
  await prepare(args)
  const checked = await verify(args)
  await t.run(async (ctx) => {
    await ctx.db.insert("administrativeDocuments", {
      ...doc,
      organizationId: otherOrg,
      userId: "test",
      createdAt: Date.now(),
    })
    await ctx.db.delete(transactionId)
  })
  expect((await list("administrativeDocuments")).page[0].state).toBe("shared")
  expect((await list("transactionAttachments")).page[0].state).toBe("invalid_link")
  expect((await list("transactionReturns")).page[0].state).toBe("invalid_link")
  await expect(
    t.mutation(migration.finalize, { ...args, ...checked, confirmation }),
  ).rejects.toThrow()
  await t.run((ctx) => ctx.db.patch(scope.organizationId, { status: "suspended" }))
  await expect(prepare(args)).rejects.toThrow()
  expect(await read(doc.storageId)).toBe("first")
  expect(await read(proofId)).toBe("proof")
  expect(await read(refundId)).toBe("refund")
})
