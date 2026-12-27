/// <reference types="vite/client" />
// Generated test fixtures only. All records belong to a disposable synthetic database.
import { convexTest } from "convex-test"
import { describe, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import { salesPage, summarizeSales } from "../lib/mercadolivre/workspace-sales-summary"
import { summarizeCompleted } from "../lib/mercadolivre/completed-sales"
import { summarizeProductCosts } from "../lib/mercadolivre/product-costs"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"
import { allocateFreight, syncLinkedCost } from "./supply"
import { requireActiveOrg, type OrganizationRole } from "./tenant"
import { privateFileUrl } from "./privateFiles"

const modules = import.meta.glob("./**/*.ts")
const when = "2025-02-04"
function identity(subject: string) {
  return {
    subject,
    issuer: "https://supply.example.test",
    tokenIdentifier: "https://supply.example.test|" + subject,
  }
}
async function fixture(queryLimit?: number) {
  const t = convexTest({
    schema,
    modules,
    transactionLimits: queryLimit ? { databaseQueries: queryLimit } : false,
  })
  const owner = t.withIdentity(identity("owner"))
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Depósito" })
  const scope = { organizationId }
  async function add(role: OrganizationRole) {
    const who = identity(role),
      user = t.withIdentity(who)
    await t.run((ctx) =>
      ctx.db.insert("organizationMembers", {
        organizationId,
        authUserId: who.tokenIdentifier,
        role,
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
    await user.mutation(api.organizations.setActive, scope)
    return user
  }
  const [buyer, stock, finance, viewer] = await Promise.all([
    add("purchasing"),
    add("stock"),
    add("finance"),
    add("viewer"),
  ])
  async function file(kind: "invoice" | "evidence" | "proof" = "invoice", role = "stock") {
    return t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["%PDF-1.5"]))
      return ctx.db.insert("opsFiles", {
        ...scope,
        kind,
        storageId,
        name: "doc.pdf",
        author: identity(role).tokenIdentifier,
        size: 8,
      })
    })
  }
  const productId = (await owner.mutation(api.supply.product, {
    ...scope,
    requestId: "sku",
    sku: "test-a",
    name: "Produto sintético A",
    boxSize: 5,
    unitCents: 12000,
  })) as Id<"supplyInventory">
  const get = async () => (await owner.query(api.supply.inventory, scope)).products[0]
  async function count(count: number, version: number, requestId: string) {
    return {
      ...scope,
      requestId,
      productId,
      version,
      count,
      boxes: true,
      fileId: await file("evidence"),
      reason: "Conferência",
    }
  }
  const data = {
    date: when,
    channel: "Canal fictício A",
    number: "102",
    items: [{ productId, quantity: 5, unitCents: 10800 }],
  }
  async function uploadPhoto(user = owner, kind = "evidence", org = organizationId) {
    const response = await user.fetch("/api/files", {
      method: "POST",
      headers: { "x-file-org": org, "x-file-name": "foto.png", "x-file-kind": kind },
      body: Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    })
    expect(response.status).toBe(200)
    return ((await response.json()) as { id: Id<"opsFiles"> }).id
  }
  return {
    t,
    owner,
    buyer,
    stock,
    finance,
    viewer,
    scope,
    file,
    productId,
    get,
    count,
    data,
    uploadPhoto,
  }
}

describe("Fotos privadas de produto", () => {
  it("autoriza somente estoque e administração, sem abrir as outras evidências", async () => {
    const { t, scope, owner, stock, buyer, finance, viewer, uploadPhoto, file, productId } =
      await fixture()
    const photoId = await uploadPhoto()
    const input = {
      ...scope,
      productId,
      version: 1,
      coverageDays: 60,
      photoId,
      photoReference: true,
    }
    const url = privateFileUrl("operations", scope.organizationId, photoId)
    expect((await stock.fetch(url)).status).toBe(404)
    for (const user of [stock, buyer, finance, viewer]) {
      await expect(user.mutation(api.supply.configureProduct, input)).rejects.toThrow()
    }
    await owner.mutation(api.supply.configureProduct, input)
    for (const user of [owner, stock]) {
      const product = (await user.query(api.supply.inventory, scope)).products[0]
      expect(product).toMatchObject({ photoId, photoReference: true, quantity: 0 })
      const response = await user.fetch(url)
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toContain("no-store")
      expect(response.headers.get("content-type")).toBe("application/octet-stream")
    }
    for (const user of [finance, buyer]) {
      const product = (await user.query(api.supply.inventory, scope)).products[0]
      expect(product.photoId).toBeUndefined()
      expect(product.photoReference).toBeUndefined()
    }
    const stranger = t.withIdentity(identity("stranger"))
    await stranger.mutation(api.organizations.createOwned, { name: "Outra empresa" })
    for (const user of [buyer, finance, viewer, stranger])
      expect((await user.fetch(url)).status).toBe(404)
    const evidence = await file("evidence", "owner")
    await owner.mutation(api.supply.product, {
      ...scope,
      requestId: "sku2",
      sku: "test-b",
      name: "B",
      openingCount: 1,
      fileId: evidence,
    })
    const other = privateFileUrl("operations", scope.organizationId, evidence)
    expect((await stock.fetch(other)).status).toBe(404)
    expect((await finance.fetch(other)).status).toBe(200)
    // Newer photos must not consume a page of the finance evidence archive.
    await owner.mutation(api.supply.configureProduct, {
      ...input,
      photoId: await uploadPhoto(),
      version: 2,
      confirmPhoto: true,
    })
    const archive = await finance.query(api.ops.archive, {
      ...scope,
      kind: "evidence",
      paginationOpts: { cursor: null, numItems: 1 },
    })
    expect(archive.page.map((f) => f.id)).toEqual([evidence])
  })
  it("exige confirmação para substituir fotos e anúncios e revoga o acesso à foto anterior", async () => {
    const { t, scope, owner, stock, uploadPhoto, productId, get } = await fixture()
    await t.run((ctx) =>
      ctx.db.insert("fullLinks", {
        ...scope,
        productId,
        itemId: "MLB12345",
        variationId: "",
        sellerId: "42",
        createdBy: "owner",
      }),
    )
    const input = { ...scope, productId, coverageDays: 60 }
    const first = { ...input, version: 1, photoId: await uploadPhoto(), photoReference: true }
    const configure = api.supply.configureProduct
    await expect(owner.mutation(configure, first)).rejects.toThrow("Confirme")
    await owner.mutation(configure, { ...first, confirmPhoto: true })
    await owner.mutation(configure, { ...input, version: 2 })
    expect(await get()).toMatchObject({ photoId: first.photoId, photoReference: true })
    const change = { ...input, version: 3, photoId: await uploadPhoto() }
    await expect(owner.mutation(configure, change)).rejects.toThrow("Confirme")
    await expect(
      owner.mutation(configure, { ...change, version: 2, confirmPhoto: true }),
    ).rejects.toThrow("Saldo alterado")
    await owner.mutation(configure, { ...change, confirmPhoto: true })
    expect(await get()).toMatchObject({
      photoId: change.photoId,
      photoReference: false,
      version: 4,
    })
    const read = (id: string) => stock.fetch(privateFileUrl("operations", scope.organizationId, id))
    expect((await read(first.photoId)).status).toBe(404)
    expect((await read(change.photoId)).status).toBe(200)
    await expect(
      owner.mutation(configure, { ...first, version: 4, confirmPhoto: true }),
    ).rejects.toThrow("Anexo")
  })
  it("rejeita PDF, arquivo de outra finalidade, de outro autor ou de outra empresa", async () => {
    const { t, scope, owner, stock, uploadPhoto, productId, get, file } = await fixture()
    const stranger = t.withIdentity(identity("another"))
    const org = await stranger.mutation(api.organizations.createOwned, { name: "Outra empresa" })
    const pdf = await file("evidence", "owner")
    const foreign = await uploadPhoto(stranger, "evidence", org)
    const copy = await uploadPhoto()
    await t.run(async (ctx) => {
      const existing = (await ctx.db.get(copy))!
      await ctx.db.insert("opsFiles", {
        ...scope,
        storageId: existing.storageId,
        author: existing.author,
        size: existing.size,
        name: "cópia.png",
        kind: "evidence",
      })
    })
    for (const photoId of [
      pdf,
      foreign,
      copy,
      await uploadPhoto(stock),
      await uploadPhoto(owner, "invoice"),
    ]) {
      await expect(
        owner.mutation(api.supply.configureProduct, {
          ...scope,
          productId,
          version: 1,
          coverageDays: 60,
          photoId,
        }),
      ).rejects.toThrow()
      expect((await t.run((ctx) => ctx.db.get(photoId)))?.ref).toBeUndefined()
    }
    expect((await get()).photoId).toBeUndefined()
    expect((await get()).version).toBe(1)
  })
})

describe("Operação da filial", () => {
  it("abre somente o saldo físico comprovado, sem somar o legado nem registrar compras", async () => {
    const { t, scope, file, owner, stock, buyer } = await fixture()
    const legacyId = await owner.mutation(api.stock.addProduct, {
      userId: "owner",
      name: "Exemplo",
      sku: "OLD",
      mlItemId: "MLB1234567",
      category: "Casa",
      quantity: 10,
      minStock: 0,
      unitCost: 12,
    })
    const proof = await file("evidence", "owner")
    const input = {
      ...scope,
      requestId: "fisico",
      name: "Exemplo",
      sku: "old",
      legacyId,
      fileId: proof,
      count: 10,
      openingCount: 1,
    }
    await expect(owner.mutation(api.supply.product, { ...input, count: 9 })).rejects.toThrow(
      "saldo legado",
    )
    const created = await owner.mutation(api.supply.product, input)
    expect(await owner.mutation(api.supply.product, input)).toEqual(created)
    const plain = {
      ...scope,
      requestId: "abertura",
      sku: "new",
      name: "Exemplo B",
      openingCount: 3,
    }
    await expect(owner.mutation(api.supply.product, plain)).rejects.toThrow("prova")
    for (const role of [stock, buyer])
      await expect(
        role.mutation(api.supply.product, { ...plain, fileId: await file("evidence") }),
      ).rejects.toThrow("administrador")
    const fileId = await file("evidence", "owner")
    await expect(
      owner.mutation(api.supply.product, { ...plain, openingCount: 1.5, fileId }),
    ).rejects.toThrow("quantidades")
    await owner.mutation(api.supply.product, { ...plain, fileId })
    const rows = (await owner.query(api.supply.inventory, scope)).products
    expect(rows.find((p) => p._id === created)).toMatchObject({ quantity: 1, unitCost: 12 })
    expect(rows.find((p) => p.sku === "NEW")).toMatchObject({ quantity: 3, pendingCost: true })
    await t.run(async (ctx) => {
      const movements = await ctx.db.query("supplyMovements").take(3)
      expect(movements).toHaveLength(2)
      expect(movements[0]).toMatchObject({ kind: "opening", before: 0, after: 1, fileId: proof })
      expect(movements[0].reason).toContain("10 un.")
      expect(await ctx.db.query("supplyOrders").first()).toBeNull()
      expect((await ctx.db.get(legacyId))?.quantity).toBe(10)
    })
  })
  it("soma as pendências por SKU e empresa com um orçamento fixo de consultas", async () => {
    // The number of SKUs exceeds the query budget. A per-SKU lookup must fail.
    const { t, scope, owner, stock, buyer, finance, productId, data } = await fixture(20)
    const other = t.withIdentity(identity("outside"))
    const organizationId = await other.mutation(api.organizations.createOwned, { name: "Outra" })
    const variants: Id<"supplyInventory">[] = []
    for (let i = 0; i < 25; i++) {
      const id = await owner.mutation(api.supply.product, {
        ...scope,
        requestId: "v" + i,
        sku: "test-a",
        variation: String(i),
        name: "Variante " + i,
      })
      variants.push(id as Id<"supplyInventory">)
    }
    const extra = [
      { productId, quantity: 3 },
      { productId: variants[0], quantity: 3 },
    ]
    const purchaseId = (await owner.mutation(api.supply.purchase, {
      ...scope,
      requestId: "order",
      data: { ...data, items: [...data.items, ...extra] },
    })) as Id<"supplyOrders">
    // Even a stale cross-company reference must not change the stock forecast.
    await t.run((ctx) =>
      ctx.db.insert("supplyLines", {
        organizationId,
        productId,
        purchaseId,
        quantity: 4,
        received: 1,
        damaged: 0,
        pending: 3,
      }),
    )
    const { products } = await stock.query(api.supply.inventory, scope)
    expect(products).toHaveLength(26)
    expect(products.find((p) => p._id === productId)?.incoming).toBe(8)
    expect(products.find((p) => p.variation === "0")?.incoming).toBe(3)
    expect(products.filter((p) => p.incoming === 0)).toHaveLength(24)
    for (const role of [buyer, finance]) {
      const { products } = await role.query(api.supply.inventory, scope)
      expect(products.every((p) => p.incoming === 0 && p.reserved === null)).toBe(true)
    }
  })
  it("mantém a conferência manual com mais de 100 linhas abertas por SKU", async () => {
    const { owner, scope, data, get, productId } = await fixture()
    const order = (number: string, size: number) =>
      owner.mutation(api.supply.purchase, {
        ...scope,
        requestId: number,
        data: {
          ...data,
          number,
          items: Array.from({ length: size }, () => ({ productId, quantity: 1 })),
        },
      })
    for (let i = 1; i <= 4; i++) await order("P" + i, 25)
    expect((await get()).incoming).toBe(100)
    await order("P5", 1)
    expect((await get()).incoming).toBeNull()
  })
  it("separa o pedido, a chegada parcial e a cobrança, com média ponderada e NF reutilizável", async () => {
    const { t, owner, buyer, stock, finance, scope, file, get, count, data } = await fixture()
    await stock.mutation(api.supply.count, await count(2, 1, "abertura"))
    await buyer.mutation(api.supply.purchase, { ...scope, requestId: "compra", data })
    await expect(
      buyer.mutation(api.supply.purchase, { ...scope, requestId: "outra", data }),
    ).rejects.toThrow("já cadastrado")
    expect(await get()).toMatchObject({ quantity: 10, incoming: 5, unitCost: 120 })
    const order = (
      await stock.query(api.supply.orders, {
        ...scope,
        paginationOpts: { cursor: null, numItems: 25 },
      })
    ).page[0]
    expect(order.lines[0].unitCents).toBeUndefined()
    const purchaseId = order._id,
      lineId = order.lines[0]._id
    const partial = {
      ...scope,
      requestId: "entrega",
      purchaseId,
      version: 1,
      date: when,
      invoiceNumber: "293",
      fileId: await file(),
      items: [{ lineId, good: 2, damaged: 0 }],
    }
    const first = await stock.mutation(api.supply.receive, partial)
    expect(await stock.mutation(api.supply.receive, partial)).toBe(first)
    expect(await get()).toMatchObject({
      quantity: 12,
      incoming: 3,
      unitCost: 120,
      pendingCost: true,
    })
    const reviewed = (
      await buyer.query(api.supply.orders, {
        ...scope,
        paginationOpts: { cursor: null, numItems: 25 },
      })
    ).page[0]
    expect(reviewed.invoices[0].fileId).toBe(partial.fileId)
    expect(
      (
        await stock.query(api.supply.orders, {
          ...scope,
          paginationOpts: { cursor: null, numItems: 25 },
        })
      ).page[0].invoices[0].fileId,
    ).toBeUndefined()
    expect(reviewed.status).toBe("partial")
    const payment = {
      ...scope,
      requestId: "finance",
      purchaseId,
      version: 2,
      prices: [{ lineId, unitCents: 10800 }],
      freightCents: 0,
      method: "paid" as const,
    }
    await expect(buyer.mutation(api.supply.pricePurchase, payment)).rejects.toThrow()
    await finance.mutation(api.supply.pricePurchase, payment)
    expect(await get()).toMatchObject({ quantity: 12, unitCost: 118, pendingCost: false })
    const rest = {
      ...scope,
      purchaseId,
      requestId: "saldo",
      version: 3,
      date: when,
      invoiceId: reviewed.invoices[0]._id,
      items: [{ lineId, good: 3, damaged: 0 }],
    }
    await stock.mutation(api.supply.receive, rest)
    expect(await get()).toMatchObject({ quantity: 15, incoming: 0, unitCost: 116 })
    await expect(
      stock.mutation(api.supply.receive, { ...rest, requestId: "repetida" }),
    ).rejects.toThrow()
    await expect(
      owner.mutation(api.supply.pricePurchase, { ...payment, requestId: "dup", version: 4 }),
    ).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("bills").collect())).toMatchObject([
      { amount: 540, recognitionOnly: true },
    ])
    expect(await t.run((ctx) => ctx.db.query("transactions").collect())).toHaveLength(0)
  })
  it("recebe diretamente, bloqueia avarias, rejeita arquivos alheios e desfaz a compra em caso de nota duplicada", async () => {
    const { t, owner, stock, buyer, scope, file, get, productId } = await fixture()
    const args = {
      ...scope,
      requestId: "avulsa",
      date: when,
      direct: { channel: "Canal fictício B", date: when, items: [{ productId, quantity: 3 }] },
      items: [{ good: 2, damaged: 1 }],
      invoiceNumber: "9",
      invoiceKey: "1".repeat(44),
    }
    await expect(
      stock.mutation(api.supply.receive, { ...args, fileId: await file("invoice", "owner") }),
    ).rejects.toThrow("Anexo")
    await expect(
      stock.mutation(api.supply.receive, { ...args, fileId: await file("evidence") }),
    ).rejects.toThrow("incompatível")
    await stock.mutation(api.supply.receive, { ...args, fileId: await file() })
    expect(await get()).toMatchObject({ quantity: 2, blocked: 1, pendingCost: true, incoming: 0 })
    await expect(
      stock.mutation(api.supply.receive, { ...args, requestId: "outra", fileId: await file() }),
    ).rejects.toThrow("Nota já registrada")
    await expect(
      stock.mutation(api.supply.receive, {
        ...args,
        invoiceKey: undefined,
        requestId: "sem-chave",
        fileId: await file(),
      }),
    ).rejects.toThrow("Nota já registrada")
    expect(
      (
        await owner.query(api.supply.orders, {
          ...scope,
          paginationOpts: { cursor: null, numItems: 25 },
        })
      ).page,
    ).toHaveLength(1)
    expect(
      (
        await buyer.query(api.supply.orders, {
          ...scope,
          paginationOpts: { cursor: null, numItems: 25 },
        })
      ).page,
    ).toHaveLength(0)
    const tasks = await t.run((ctx) => ctx.db.query("opsTasks").collect())
    expect(tasks.map((t) => t.kind).sort()).toEqual(["discrepancy", "followup"])
  })
  it("ajusta por caixa com prova e versão, preserva histórico, respeita revisão opcional e separa permissões", async () => {
    const { t, owner, buyer, finance, stock, viewer, get, scope, productId, count } =
      await fixture()
    const draft = await count(5, 1, "contar")
    await expect(buyer.mutation(api.supply.count, draft)).rejects.toThrow()
    await expect(finance.mutation(api.supply.count, draft)).rejects.toThrow()
    await expect(viewer.query(api.supply.inventory, scope)).rejects.toThrow()
    const movement = (await stock.mutation(api.supply.count, draft)) as Id<"supplyMovements">
    expect(await get()).toMatchObject({ quantity: 25, version: 2 })
    await expect(stock.mutation(api.supply.count, await count(4, 1, "outra"))).rejects.toThrow(
      "saldo mudou",
    )
    expect((await stock.query(api.supply.inventory, scope)).products[0].unitCost).toBeUndefined()
    expect((await buyer.query(api.supply.inventory, scope)).products[0].quantity).toBeNull()
    await t.run((ctx) =>
      ctx.db.insert("opsSettings", {
        ...scope,
        reviewAdjustments: false,
        alertDays: [3],
        changedBy: "owner",
      }),
    )
    await stock.mutation(api.supply.count, {
      ...(await count(4, 2, "correcao")),
      corrects: movement,
    })
    const history = await owner.query(api.supply.movements, { ...scope, productId })
    expect(history[0]).toMatchObject({ corrects: movement, before: 25, after: 20 })
    expect(
      (await stock.query(api.supply.movements, { ...scope, productId }))[0].fileId,
    ).toBeUndefined()
    expect(await t.run((ctx) => ctx.db.query("opsTasks").collect())).toHaveLength(1)
  })
  it("impede que uma conta consulte ou mova estoque de outra empresa", async () => {
    const { t, scope, productId } = await fixture()
    const outsider = t.withIdentity(identity("outsider"))
    const organizationId = await outsider.mutation(api.organizations.createOwned, { name: "Outra" })
    await expect(outsider.query(api.supply.inventory, scope)).rejects.toThrow()
    await expect(
      outsider.query(api.supply.movements, { organizationId, productId }),
    ).rejects.toThrow()
    await expect(
      outsider.mutation(api.supply.purchase, {
        organizationId,
        requestId: "cross",
        data: { channel: "Empresa de teste", date: when, items: [{ productId, quantity: 1 }] },
      }),
    ).rejects.toThrow()
  })
  it("deduplica CNPJ e códigos de fornecedor e cria parcelas uma única vez", async () => {
    const { buyer, scope, owner, finance, t, data, productId } = await fixture()
    const supplier = { ...scope, name: "Empresa de teste", registration: "00.000.000/0000-00" }
    const supplierId = (await buyer.mutation(api.supply.supplier, {
      ...supplier,
      requestId: "loja",
    })) as Id<"supplySuppliers">
    await expect(
      owner.mutation(api.supply.supplier, { ...supplier, requestId: "dupla" }),
    ).rejects.toThrow("CNPJ")
    const items = [
      { productId, quantity: 2, code: "kit" },
      { productId, quantity: 3, code: "KIT" },
    ]
    await buyer.mutation(api.supply.purchase, {
      ...scope,
      requestId: "compra",
      data: { ...data, supplierId, items },
    })
    const other = (await owner.mutation(api.supply.product, {
      ...scope,
      requestId: "outra",
      name: "B",
      sku: "B",
    })) as Id<"supplyInventory">
    await expect(
      buyer.mutation(api.supply.purchase, {
        ...scope,
        requestId: "extra",
        data: { ...data, number: "3", supplierId, items: [{ ...items[0], productId: other }] },
      }),
    ).rejects.toThrow("Código")
    const order = (
      await finance.query(api.supply.orders, {
        ...scope,
        paginationOpts: { cursor: null, numItems: 25 },
      })
    ).page[0]
    const price = {
      ...scope,
      requestId: "prices",
      version: 1,
      purchaseId: order._id,
      method: "pending" as const,
      dueDate: "2025-04-01",
      installments: 2,
      prices: order.lines.map((l) => ({ lineId: l._id, unitCents: 100 })),
      freightCents: 1,
      paidCents: 101,
    }
    await finance.mutation(api.supply.pricePurchase, price)
    await finance.mutation(api.supply.pricePurchase, price)
    const bills = await t.run((ctx) => ctx.db.query("bills").collect())
    expect(bills).toHaveLength(3)
    expect(bills.filter((b) => b.recognitionOnly)).toMatchObject([{ amount: 1.01 }])
    expect(bills.filter((b) => !b.recognitionOnly).map((b) => b.amount)).toEqual([2, 2])
    expect(bills.reduce((s, b) => s + Math.round(b.amount * 100), 0)).toBe(501)
    expect((await owner.query(api.supply.suppliers, scope)).codes).toHaveLength(1)
  })
  it("congela somente o saldo migrado e transfere a referência unitária para o anúncio vinculado", async () => {
    const { owner, scope, file } = await fixture()
    const legacyId = await owner.mutation(api.stock.addProduct, {
      userId: "owner",
      name: "Produto sintético B",
      sku: "TEST-B",
      category: "Casa",
      quantity: 7,
      minStock: 2,
      unitCost: 18,
      mlItemId: "MLB123456",
    })
    const id = (await owner.mutation(api.supply.product, {
      ...scope,
      requestId: "legado",
      name: "Produto sintético B",
      sku: "test-b",
      count: 7,
      fileId: await file("evidence", "owner"),
      legacyId,
    })) as Id<"supplyInventory">
    await expect(
      owner.mutation(api.stock.addMovement, {
        userId: "owner",
        productId: legacyId,
        type: "out",
        quantity: 1,
        date: when,
      }),
    ).rejects.toThrow("migrado")
    await owner.run(async (ctx) => {
      const p = await ctx.db.get(id)
      if (p) await syncLinkedCost(ctx, await requireActiveOrg(ctx), p, "MLB654321", "")
    })
    const listings = [
      { itemId: "MLB654321", sku: "TEST-B" },
      { itemId: "MLB654321", sku: "OUTRO" },
    ]
    const result = await owner.query(api.finance.getListingCosts, { ...scope, listings })
    expect(result.results[0].current?.unitCost).toBe(18)
    expect(result.results[1].current).toBeNull()
  })
  it("rateia o frete com precisão de centavos e sem cobrar duas vezes", () => {
    expect(
      allocateFreight(
        [
          { quantity: 1, unitCents: 10 },
          { quantity: 3, unitCents: 10 },
        ],
        100,
      ),
    ).toEqual([25, 75])
    expect(
      allocateFreight(
        [
          { quantity: 1, unitCents: 0 },
          { quantity: 1, unitCents: 0 },
        ],
        1,
      ),
    ).toEqual([1, 0])
  })
})

it("preserva o custo da venda entre duas entradas no mesmo dia e as exceções da embalagem", () => {
  const itemId = "MLB123456",
    sku = "TEST-A",
    validFrom = "2026-12-04"
  const summary = summarizeSales(
    "2026-12",
    salesPage.parse({
      paging: { total: 2, offset: 0, limit: 50 },
      results: [11, 14].map((h, i) => ({
        id: i + 1,
        status: "paid",
        date_created: validFrom + "T" + h + ":00:00-03:00",
        currency_id: "BRL",
        total_amount: 300,
        shipping: { id: i + 1 },
        order_items: [
          { quantity: 2, unit_price: 150, sale_fee: 5, item: { id: itemId, seller_sku: sku } },
        ],
      })),
    }).results,
    true,
  )
  const financial = summarizeCompleted(
    summary,
    new Map(
      ["1", "2"].map((k) => [k, { status: "delivered", cost: 5, logisticType: "fulfillment" }]),
    ),
  )
  const product = { itemId, sku, validFrom }
  const prices = [
    { ...product, unitCost: 120, effectiveAt: Date.parse(validFrom + "T10:00:00-03:00") },
    { ...product, unitCost: 118, effectiveAt: Date.parse(validFrom + "T13:00:00-03:00") },
  ]
  const defaults = [{ validFrom, packaging: 0.5, taxRate: 4, flexCost: null }]
  expect(summarizeProductCosts(summary, financial, prices, defaults)).toMatchObject({
    details: { "1": { merchandise: 240, packaging: 1 }, "2": { merchandise: 236, packaging: 1 } },
  })
  const manual = { ...product, validFrom: "2026-12-01", unitCost: 100, packaging: 1.5 }
  expect(summarizeProductCosts(summary, financial, [manual, ...prices], defaults)).toMatchObject({
    details: { "1": { merchandise: 240, packaging: 3 }, "2": { merchandise: 236, packaging: 3 } },
  })
  expect(
    summarizeProductCosts(summary, financial, [{ ...manual, sku: "OUTRO" }, ...prices], defaults),
  ).toMatchObject({
    details: { "1": { merchandise: 240, packaging: 1 }, "2": { merchandise: 236, packaging: 1 } },
  })
})
it("conferência de caixa 100 → 95 → 96 é imediata, auditada e não altera saldo novamente quando revista", async () => {
  const { t, owner, stock, scope, count, productId, get } = await fixture()
  await stock.mutation(api.supply.count, await count(20, 1, "100"))
  const change = await count(19, 2, "95")
  const movement = (await stock.mutation(api.supply.count, change)) as Id<"supplyMovements">
  await stock.mutation(api.supply.count, change)
  const review = await t.run(async (ctx) =>
    (await ctx.db.query("opsTasks").collect()).find((x) => x.ref === movement),
  )
  expect(review?.kind).toBe("adjustment")
  if (!review) throw new Error("Ausência de revisão")
  await owner.mutation(api.ops.decide, {
    ...scope,
    id: review._id,
    version: review.version,
    action: "resolve",
    reason: "Conferido",
  })
  expect(await get()).toMatchObject({ quantity: 95 })
  await stock.mutation(api.supply.count, {
    ...(await count(96, 3, "96")),
    boxes: false,
    corrects: movement,
  })
  const history = await owner.query(api.supply.movements, { ...scope, productId })
  expect(history).toHaveLength(3)
  expect(history[0]).toMatchObject({ before: 95, after: 96, corrects: movement })
  expect(await get()).toMatchObject({ quantity: 96 })
})

describe("Histórico do custo médio", () => {
  async function costFixture() {
    const x = await fixture()
    const { owner, t, scope, productId, stock, file, finance } = x
    const listing = { itemId: "MLB9000", sku: "TEST-A" }
    await owner.run(async (ctx) => {
      await ctx.db.patch(productId, { quantity: 1, unitCost: 10 })
      const org = await requireActiveOrg(ctx)
      for (const variationId of ["", "332"]) {
        await ctx.db.insert("fullLinks", {
          ...scope,
          productId,
          sellerId: "12345",
          itemId: listing.itemId,
          variationId,
          createdBy: org.authUserId,
          verifiedAt: Date.now(),
        })
        await syncLinkedCost(ctx, org, (await ctx.db.get(productId))!, listing.itemId, variationId)
      }
    })
    const read = async () =>
      (await owner.query(api.finance.getListingCosts, { ...scope, listings: [listing] })).results[0]
    const purchase = async (id: string, n = 1) => {
      const receiptId = (await stock.mutation(api.supply.receive, {
        ...scope,
        requestId: "delivery-" + id,
        direct: {
          date: when,
          channel: "Teste",
          number: id,
          items: Array.from({ length: n }, () => ({ productId, quantity: 1 })),
        },
        date: when,
        invoiceNumber: id,
        fileId: await file(),
        items: Array.from({ length: n }, () => ({ good: 1, damaged: 0 })),
      })) as Id<"supplyReceipts">
      const { purchaseId, lines } = (await t.run((ctx) => ctx.db.get(receiptId)))!
      return (price: number) =>
        finance.mutation(api.supply.pricePurchase, {
          ...scope,
          requestId: "price-" + id,
          purchaseId,
          version: 2,
          method: "paid",
          freightCents: 0,
          prices: lines.map((l) => ({ lineId: l.lineId, unitCents: price * 100 })),
        })
    }
    return { ...x, listing, read, purchase }
  }
  it("suspende custo na chegada, recompõe a média desde o recebimento e ignora 500 movimentos de saída", async () => {
    const { t, scope, owner, productId, get, read, purchase, listing } = await costFixture()
    const confirm = await purchase("500")
    const history = async () => (await owner.query(api.finance.getProductCostHistory, scope))!
    const pending = (await history()).filter((x) => "pending" in x && x.pending)
    expect(pending).toHaveLength(2)
    expect(await read()).toMatchObject({ current: null, pending: true })
    await t.run(async (ctx) => {
      for (let i = 0; i < 500; i++)
        await ctx.db.insert("supplyMovements", {
          ...scope,
          actor: "test",
          productId,
          kind: "ml",
          reason: "Reserva",
          before: 2,
          after: 2,
        })
    })
    await confirm(30)
    expect(await get()).toMatchObject({ quantity: 2, pendingCost: false, unitCost: 20 })
    expect(await read()).toMatchObject({ current: { unitCost: 20 }, pending: false })
    const resolved = await history()
    for (const v of pending) expect(resolved).toContainEqual({ ...v, pending: false, unitCost: 20 })
    await owner.mutation(api.finance.saveProductCosts, {
      ...scope,
      listings: [listing],
      validFrom: "2024-01-01",
      unitCost: 3,
      shareReference: false,
      packaging: 0.7,
    })
    expect(await read()).toMatchObject({ current: { unitCost: 20, packaging: 0.7 } })
  })
  it("recompõe duas médias, na ordem dos recebimentos, mesmo com conferência em ordem inversa", async () => {
    const { owner, scope, get, purchase, read } = await costFixture()
    const first = await purchase("A")
    const second = await purchase("B")
    await second(50)
    expect(await get()).toMatchObject({ quantity: 3, pendingCost: true })
    expect(await read()).toMatchObject({ current: null, pending: true })
    await first(30)
    expect(await get()).toMatchObject({ unitCost: 30, pendingCost: false })
    const resolved = (await owner.query(api.finance.getProductCostHistory, scope))!
    expect(
      resolved.filter((v) => !("variationId" in v) || !v.variationId).map((v) => v.unitCost),
    ).toEqual([30, 20, 10])
    expect(await read()).toMatchObject({ current: { unitCost: 30 }, pending: false })
  })
  it("retoma em lotes, preserva casas decimais da média e não registra a despesa novamente", async () => {
    vi.useFakeTimers()
    try {
      const { t, get, purchase } = await costFixture()
      const confirm = await purchase("lote", 19)
      await confirm(13)
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      const product = await get()
      expect(product).toMatchObject({ quantity: 20, pendingCost: false })
      expect(product.unitCost).toBeCloseTo(12.85)
      expect(await t.run((ctx) => ctx.db.query("bills").take(2))).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
