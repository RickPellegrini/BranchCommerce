import { describe, it, expect } from "vitest"
import {
  canGroupCosts,
  createQuoteQueue,
  currentForListing,
  listingMargin,
  quotePath,
  readQuote,
} from "./listing-margin"

const listing = {
  id: "MLB123",
  price: 100,
  currency_id: "BRL",
  sku: "A",
  listing_type_id: "gold_special",
  category_id: "MLB456",
  condition: "new",
  shipping: { mode: "me2", logistic_type: "fulfillment", free_shipping: false },
}
const cost = { sku: "A", unitCost: 50, validFrom: "2026-11-01" }
const defaults = {
  validFrom: "2026-10-01",
  packaging: 3,
  packagingFull: 1,
  taxRate: 4,
  flexCost: 13,
}
const quote = { saleFee: 10, shippingCost: 20, partial: false }

describe("margem por unidade anunciada", () => {
  it.each([
    "fulfillment",
    "xd_drop_off",
    "cross_docking",
    "drop_off",
    "self_service",
    "turbo",
    null,
  ])("usa uma embalagem única e mantém a exceção do SKU em %s", (logistic_type) => {
    const row = { ...listing, shipping: { ...listing.shipping, logistic_type } }
    const pack = {
      validFrom: defaults.validFrom,
      packaging: 0.5,
      taxRate: null,
      flexCost: null,
    }
    expect(listingMargin(row, cost, pack, quote, 15)).toMatchObject({
      packaging: 0.5,
      customPackaging: false,
      tax: null,
      status: "pending",
    })
    for (const value of [0, 2.35]) {
      expect(listingMargin(row, { ...cost, packaging: value }, pack, quote, 15)).toMatchObject({
        packaging: value,
        customPackaging: true,
      })
    }
  })
  it("aplica a embalagem sem depender do frete quando o padrão é único", () => {
    const row = { ...listing, shipping: null }
    expect(
      listingMargin(row, cost, { ...defaults, packaging: 0.5, packagingFull: 0.5 }, quote, 15),
    ).toMatchObject({
      packaging: 0.5,
      shipping: null,
      status: "pending",
    })
    expect(listingMargin(row, cost, defaults, quote, 15).packaging).toBeNull()
  })
  it("respeita a regra anterior de embalagem Full, preço vigente e meta inclusiva", () => {
    expect(listingMargin(listing, cost, defaults, quote, 15)).toMatchObject({
      purchase: 50,
      packaging: 1,
      fee: 10,
      shipping: 20,
      tax: 4,
      total: 85,
      net: 15,
      margin: 15,
      status: "ok",
    })
    expect(listingMargin(listing, cost, defaults, quote, 15.01)).toMatchObject({ status: "low" })
    expect(listingMargin(listing, { ...cost, unitCost: 70 }, defaults, quote, 15)).toMatchObject({
      net: -5,
      margin: -5,
      status: "loss",
    })
  })
  it("compara a meta antes do arredondamento, mesmo a um centavo do limite", () => {
    const result = listingMargin(
      { ...listing, price: 1000 },
      { ...cost, unitCost: 779.01 },
      defaults,
      quote,
      15,
    )
    expect(result).toMatchObject({ net: 149.99, margin: 15, status: "low", roundedUpToLimit: true })
    expect(
      listingMargin({ ...listing, price: 1000 }, { ...cost, unitCost: 779 }, defaults, quote, 15),
    ).toMatchObject({ net: 150, status: "ok", roundedUpToLimit: false })
    expect(
      listingMargin({ ...listing, price: 1000 }, { ...cost, unitCost: 929.01 }, defaults, quote, 0),
    ).toMatchObject({ net: -0.01, status: "loss", roundedUpToLimit: true })
  })
  it("separa o editor para SKUs, custos ou complementos incompatíveis", () => {
    const rows = [listing, { ...listing, id: "MLB999" }]
    const saved = { current: cost, legacy: null, reference: null, conflict: false }
    const entries = (current: typeof cost | null | (typeof cost & { packaging: number })) =>
      new Map([
        [listing.id, saved],
        ["MLB999", { ...saved, current }],
      ])
    expect(canGroupCosts(rows, entries(cost))).toBe(true)
    expect(canGroupCosts([listing, { ...rows[1], sku: "B" }], entries(cost))).toBe(false)
    expect(canGroupCosts(rows, entries(null))).toBe(false)
    expect(canGroupCosts(rows, entries({ ...cost, unitCost: 42 }))).toBe(false)
    expect(canGroupCosts(rows, entries({ ...cost, packaging: 2 }))).toBe(false)
    expect(canGroupCosts(rows, entries({ ...cost, sku: "B" }))).toBe(false)
  })
  it("honra valores zero explícitos e personalização por SKU em centavos", () => {
    expect(
      listingMargin(
        { ...listing, price: 299.99 },
        { ...cost, unitCost: 151.21, packaging: 0, taxRate: 3.65 },
        defaults,
        { ...quote, shippingCost: 0 },
        15,
      ),
    ).toMatchObject({
      tax: 10.95,
      packaging: 0,
      shipping: 0,
      total: 172.16,
      net: 127.83,
      margin: 42.61,
    })
    expect(
      listingMargin(
        listing,
        { ...cost, unitCost: 0, packaging: 0, taxRate: 0 },
        null,
        { saleFee: 0, shippingCost: 0, partial: false },
        15,
      ),
    ).toMatchObject({ tax: 0, total: 0, net: 100, status: "ok" })
  })
  it.each(["self_service", "turbo"])(
    "aplica o custo próprio para %s, sem somar o frete duas vezes",
    (logistic_type) => {
      const own = { ...listing, shipping: { ...listing.shipping, logistic_type } }
      expect(listingMargin(own, cost, defaults, quote, 15)).toMatchObject({
        packaging: 3,
        shipping: 13,
        total: 80,
        net: 20,
      })
      expect(listingMargin(own, { ...cost, flexCost: 11.9 }, defaults, quote, 15)).toMatchObject({
        shipping: 11.9,
        total: 78.9,
        net: 21.1,
      })
    },
  )
  it("deixa a margem pendente quando faltam valores, sem perder os disponíveis", () => {
    expect(listingMargin(listing, null, defaults, quote, 15)).toMatchObject({
      subtotal: 35,
      total: null,
      net: null,
      margin: null,
      status: "pending",
    })
    expect(listingMargin(listing, cost, null, quote, 15)).toMatchObject({
      subtotal: 80,
      packaging: null,
      tax: null,
      total: null,
      net: null,
      status: "pending",
    })
    expect(
      listingMargin(listing, cost, defaults, { ...quote, shippingCost: null }, 15),
    ).toMatchObject({ subtotal: 65, total: null, margin: null })
    expect(listingMargin(listing, cost, defaults, { ...quote, saleFee: null }, 15)).toMatchObject({
      subtotal: 75,
      total: null,
      margin: null,
    })
  })
  it("não reaproveita custo de outro SKU nem de uma variação", () => {
    expect(currentForListing(listing, { ...cost, sku: "B" })).toBeNull()
    expect(currentForListing({ ...listing, sku: null }, cost)).toBeNull()
    expect(currentForListing({ ...listing, hasVariations: true }, cost)).toBeNull()
    expect(listingMargin({ ...listing, sku: "C" }, cost, defaults, quote, 15)).toMatchObject({
      purchase: null,
      status: "pending",
    })
  })
  it("cota o anúncio da empresa com o tipo de frete correto, sem enviar custos internos", () => {
    const params = new URL(quotePath("x", listing)!, "https://branchcommercehub.com").searchParams
    expect(Object.fromEntries(params)).toEqual({
      organizationId: "x",
      item_id: listing.id,
      price: "100",
      category_id: listing.category_id,
      listing_type_id: listing.listing_type_id,
      shipping_mode: "me2",
      logistic_type: "fulfillment",
      free_shipping: "false",
      condition: "new",
    })
    for (const patch of [
      { hasVariations: true },
      { price: 0 },
      { currency_id: "USD" },
      { category_id: null },
      { id: "MLB123&foo=0" },
      { listing_type_id: "free" },
    ]) {
      expect(quotePath("x", { ...listing, ...patch })).toBeNull()
    }
  })
  it("descarta outras empresas, moedas, frete de outra origem e tarifas inválidas", () => {
    const data = {
      ...quote,
      organizationId: "x",
      currency: "BRL",
      shippingSource: "item",
      fixedFee: 5,
    }
    expect(readQuote({ ok: true, data }, "x")).toEqual(quote)
    expect(readQuote({ ok: true, data }, "other")).toBeNull()
    expect(readQuote({ ok: true, data: { ...data, currency: "USD" } }, "x")).toBeNull()
    expect(
      readQuote({ ok: true, data: { ...data, saleFee: -1, shippingSource: "category" } }, "x"),
    ).toMatchObject({ shippingCost: null, saleFee: null })
  })
  it("limita as cotações simultâneas e ignora solicitações canceladas", async () => {
    const enqueue = createQuoteQueue()
    const controllers = Array.from({ length: 6 }, () => new AbortController())
    const calls: number[] = []
    const done: (() => void)[] = []
    controllers.forEach((ctl, i) =>
      enqueue(
        ctl.signal,
        () =>
          new Promise<void>((resolve) => {
            calls.push(i)
            done.push(resolve)
          }),
      ),
    )
    controllers[3].abort()
    expect(calls).toEqual([0, 1, 2])
    done[0]()
    await Promise.resolve()
    expect(calls).toEqual([0, 1, 2, 4])
    done[1]()
    await Promise.resolve()
    expect(calls).toEqual([0, 1, 2, 4, 5])
    done.forEach((resolve) => resolve())
  })
})
