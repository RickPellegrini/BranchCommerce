/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import { api } from "./_generated/api"
import { privateFileUrl } from "./privateFiles"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const identity = (subject: string) => ({
  subject,
  issuer: "https://issuer.example.test",
  email: subject + "@example.test",
  emailVerified: true,
})

async function fixture() {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity(identity("one"))
  const other = t.withIdentity(identity("two"))
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "First" })
  const otherOrg = await other.mutation(api.organizations.createOwned, { name: "Second" })
  const store = (text: string) =>
    t.run((ctx) => ctx.storage.store(new Blob([text], { type: "application/pdf" })))
  const storageId = await store("file")
  const document = {
    organizationId,
    storageId,
    title: "Contrato",
    fileName: "contrato.pdf",
    fileType: "application/pdf",
    fileSize: 4,
    category: "Contratos",
  }
  const documentId = await owner.mutation(api.administrativeDocuments.registerDocument, document)
  const categoryId = await owner.mutation(api.finance.addCategory, {
    organizationId,
    kind: "expense",
    name: "Cost",
  })
  const transactionId = await owner.mutation(api.finance.addTransaction, {
    organizationId,
    categoryId,
    kind: "expense",
    amount: 4,
    description: "Cost",
    date: "2026-01-01",
  })
  const proof = {
    organizationId,
    transactionId,
    storageId: await store("proof"),
    fileName: "recibo.pdf",
    mimeType: "application/pdf",
    byteSize: 5,
  }
  const attachmentId = await owner.mutation(api.finance.registerTransactionAttachment, proof)
  const docUrl = privateFileUrl("administrative", organizationId, documentId)
  const proofUrl = privateFileUrl("payment_proof", organizationId, attachmentId)
  return {
    t,
    owner,
    other,
    organizationId,
    otherOrg,
    document,
    documentId,
    proof,
    attachmentId,
    store,
    docUrl,
    proofUrl,
  }
}

describe("Acesso a arquivos da empresa", () => {
  it("filtra anexos junto com os lançamentos e preserva o vínculo em novas tentativas", async () => {
    const { owner, organizationId, attachmentId, proof, store } = await fixture()
    const data = await owner.query(api.finance.getDashboardData, {
      organizationId,
      startDate: "2026-02-01",
    })
    expect(data.transactions).toEqual([])
    expect(data.transactionAttachments).toEqual([])
    expect(await owner.mutation(api.finance.registerTransactionAttachment, proof)).toBe(
      attachmentId,
    )
    await expect(
      owner.mutation(api.finance.registerTransactionAttachment, {
        ...proof,
        storageId: await store("other"),
      }),
    ).rejects.toThrow(/esse nome e tamanho/)
  })

  it("valida o estorno antes de lançar o crédito e reserva a prova para um único registro", async () => {
    const { owner, organizationId, proof, store } = await fixture()
    const input = {
      organizationId,
      sourceTransactionId: proof.transactionId,
      creditAmount: 4,
      note: "Crédito recebido",
      reason: "defect" as const,
      proofStorageId: await store("crédito"),
      proofFileName: "credito.pdf",
    }
    for (const creditAmount of [0, -1, 4.01]) {
      await expect(
        owner.mutation(api.finance.startReturnForTransaction, { ...input, creditAmount }),
      ).rejects.toThrow()
    }
    await expect(
      owner.mutation(api.finance.startReturnForTransaction, {
        ...input,
        proofStorageId: proof.storageId,
      }),
    ).rejects.toThrow()
    await owner.mutation(api.finance.startReturnForTransaction, input)
    const result = await owner.query(api.finance.getDashboardData, { organizationId })
    expect(result.transactionReturns).toHaveLength(1)
    expect(result.transactionReturns[0].hasProof).toBe(true)
    expect(result.transactionReturns[0]).not.toHaveProperty("proofStorageId")
    expect(result.transactions.filter((t) => t.kind === "income")).toHaveLength(1)
    await expect(
      owner.mutation(api.finance.registerTransactionAttachment, {
        ...proof,
        fileName: "outra.pdf",
        storageId: input.proofStorageId,
        byteSize: new Blob(["crédito"]).size,
      }),
    ).rejects.toThrow()
  })

  it("retorna apenas rotas privadas e permite baixar os dois tipos com sessão válida", async () => {
    const { owner, organizationId, documentId, attachmentId, docUrl, proofUrl } = await fixture()
    const docs = await owner.query(api.administrativeDocuments.listDocuments, { organizationId })
    expect(docs).toHaveLength(2)
    const dashboard = await owner.query(api.finance.getDashboardData, { organizationId })
    expect(dashboard.transactionAttachments[0].url).toBe(proofUrl)
    for (const record of [...docs, ...dashboard.transactionAttachments]) {
      expect(record).not.toHaveProperty("storageId")
      expect(record).not.toHaveProperty("storagePath")
    }
    expect(
      await owner.query(api.administrativeDocuments.getDocumentUrl, { organizationId, documentId }),
    ).toBe(docUrl)
    expect(await owner.query(api.finance.getAttachmentUrl, { organizationId, attachmentId })).toBe(
      proofUrl,
    )
    for (const [url, text] of [
      [docUrl, "file"],
      [proofUrl, "proof"],
    ]) {
      const res = await owner.fetch(url)
      expect(res.status).toBe(200)
      expect(res.headers.get("cache-control")).toContain("no-store")
      expect(res.headers.get("content-disposition")).toMatch(/^attachment;/)
      expect(res.headers.get("content-type")).toBe("application/octet-stream")
      expect(res.headers.has("location")).toBe(false)
      expect(await res.text()).toBe(text)
    }
  })

  it("verifica empresa ativa, associação e perfil em cada leitura, mesmo com o link antigo", async () => {
    const { t, owner, other, organizationId, otherOrg, docUrl, proofUrl, documentId } =
      await fixture()
    for (const url of [docUrl, proofUrl]) {
      expect((await t.fetch(url)).status).toBe(401)
      expect((await other.fetch(url)).status).toBe(404)
    }
    expect((await other.fetch(privateFileUrl("administrative", otherOrg, documentId))).status).toBe(
      404,
    )
    expect(
      (await owner.fetch(privateFileUrl("payment_proof", organizationId, documentId))).status,
    ).toBe(404)
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      role: "finance",
      email: identity("two").email,
    })
    await other.mutation(api.organizations.acceptPendingInvitations, {})
    expect((await other.fetch(docUrl)).status).toBe(404)
    await other.mutation(api.organizations.setActive, { organizationId })
    const current = await other.query(api.organizations.getCurrent, {})
    if (!current) throw Error("Sem associação")
    const memberId = current.membership._id
    for (const url of [docUrl, proofUrl]) expect((await other.fetch(url)).status).toBe(200)
    await owner.mutation(api.organizations.updateMemberRole, { memberId, role: "viewer" })
    for (const url of [docUrl, proofUrl]) expect((await other.fetch(url)).status).toBe(404)
    await owner.mutation(api.organizations.updateMemberRole, { memberId, role: "finance" })
    await owner.mutation(api.organizations.disableMember, { memberId })
    for (const url of [docUrl, proofUrl]) expect((await other.fetch(url)).status).toBe(404)
    await t.run((ctx) => ctx.db.patch(organizationId, { status: "suspended" }))
    expect((await owner.fetch(docUrl)).status).toBe(404)
  })

  it("revoga acesso ao arquivar, desvincular ou excluir", async () => {
    const {
      t,
      owner,
      organizationId,
      otherOrg,
      documentId,
      proof,
      attachmentId,
      docUrl,
      proofUrl,
    } = await fixture()
    await owner.mutation(api.administrativeDocuments.archiveDocument, {
      organizationId,
      documentId,
    })
    expect((await owner.fetch(docUrl)).status).toBe(404)
    expect(
      await owner.query(api.administrativeDocuments.getDocumentUrl, { organizationId, documentId }),
    ).toBeNull()
    await t.run((ctx) => ctx.db.patch(proof.transactionId, { organizationId: otherOrg }))
    expect((await owner.fetch(proofUrl)).status).toBe(404)
    expect(
      await owner.query(api.administrativeDocuments.listDocuments, { organizationId }),
    ).toHaveLength(0)
    expect(
      await owner.query(api.finance.getAttachmentUrl, { organizationId, attachmentId }),
    ).toBeNull()
    await t.run((ctx) => ctx.db.patch(proof.transactionId, { organizationId }))
    await owner.mutation(api.finance.deleteTransactionAttachment, { organizationId, attachmentId })
    expect((await owner.fetch(proofUrl)).status).toBe(404)
  })

  it("protege comprovantes de devolução quando outro registro legado aponta para o mesmo arquivo", async () => {
    const { t, owner, other, otherOrg, document, documentId, docUrl, proof, organizationId } =
      await fixture()
    await t.run((ctx) =>
      ctx.db.insert("transactionReturns", {
        organizationId,
        userId: "one",
        sourceTransactionId: proof.transactionId,
        creditTransactionId: proof.transactionId,
        proofStorageId: document.storageId,
        reason: "other",
        note: "",
        createdAt: Date.now(),
      }),
    )
    expect((await owner.fetch(docUrl)).status).toBe(404)
    await owner.mutation(api.administrativeDocuments.deleteDocument, { organizationId, documentId })
    expect(await t.run((ctx) => ctx.db.system.get("_storage", document.storageId))).not.toBeNull()
    await expect(
      other.mutation(api.administrativeDocuments.registerDocument, {
        ...document,
        organizationId: otherOrg,
      }),
    ).rejects.toThrow(/Arquivo/)
  })

  it("recusa reuso entre empresas e tabelas, extensão inválida, MIME e tamanho incompatíveis", async () => {
    const { owner, other, otherOrg, document, proof, store } = await fixture()
    await expect(
      other.mutation(api.administrativeDocuments.registerDocument, {
        ...document,
        organizationId: otherOrg,
      }),
    ).rejects.toThrow(/Arquivo/)
    await expect(
      owner.mutation(api.finance.registerTransactionAttachment, {
        ...proof,
        storageId: document.storageId,
        byteSize: document.fileSize,
      }),
    ).rejects.toThrow(/Arquivo/)
    const storageId = await store("next")
    for (const invalid of [{ fileName: "file.html" }, { fileSize: 3 }, { fileType: "text/html" }]) {
      await expect(
        owner.mutation(api.administrativeDocuments.registerDocument, {
          ...document,
          storageId,
          ...invalid,
        }),
      ).rejects.toThrow(/Arquivo/)
    }
  })
})
