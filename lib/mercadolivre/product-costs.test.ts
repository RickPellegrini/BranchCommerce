import { describe, expect, it } from "vitest"
import { salesPage, summarizeSales } from "./workspace-sales-summary"
import { summarizeCompleted } from "./completed-sales"
import { summarizeProductCosts } from "./product-costs"

const make = (variation?: number) =>
  summarizeSales(
    "2026-12",
    salesPage.parse({
      paging: { total: 2, offset: 0, limit: 50 },
      results: [5, 15].map((d, i) => ({
        id: i + 1,
        status: "paid",
        date_created: `2026-12-${String(d).padStart(2, "0")}T12:00:00-03:00`,
        currency_id: "BRL",
        total_amount: 100,
        shipping: { id: i + 1 },
        order_items: [
          {
            quantity: 2,
            unit_price: 50,
            sale_fee: 5,
            item: { id: "MLB123", seller_sku: "A", variation_id: variation },
          },
        ],
      })),
    }).results,
    true,
  )
const shipments = new Map([
  ["1", { status: "delivered", cost: 10 }],
  ["2", { status: "delivered", cost: 5 }],
])
const versions = [
  { itemId: "MLB123", sku: "A", validFrom: "2026-12-01", unitCost: 10 },
  { itemId: "MLB123", sku: "A", validFrom: "2026-12-10", unitCost: 12 },
]
describe("product costs", () => {
  it("applies the same packaging per unit to Full and Flex while keeping shipping separate", () => {
    const s = make()
    const facts = new Map([
      ["1", { status: "delivered", cost: 10, logisticType: "fulfillment" }],
      ["2", { status: "delivered", cost: 5, logisticType: "self_service" }],
    ])
    const unified = { validFrom: "2026-12-01", packaging: 0.5, taxRate: 4, flexCost: 12.9 }
    const completed = summarizeCompleted(s, facts)
    expect(summarizeProductCosts(s, completed, versions, [unified])).toMatchObject({
      packaging: 2,
      taxes: 8,
      details: { "1": { packaging: 1, contract: 0 }, "2": { packaging: 1, contract: 12.9 } },
    })
    expect(
      summarizeProductCosts(s, completed, versions, [
        { ...unified, packagingFull: 0.3 },
        { ...unified, validFrom: "2026-12-10" },
      ]),
    ).toMatchObject({ packaging: 1.6, details: { "1": { packaging: 0.6 }, "2": { packaging: 1 } } })
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), versions, [unified]).packaging,
    ).toBe(2)
  })
  it("uses the cost effective on each sale date and quantity", () => {
    const s = make()
    expect(summarizeProductCosts(s, summarizeCompleted(s, shipments), versions)).toMatchObject({
      total: 44,
      covered: 2,
      orders: { "1": 20, "2": 24 },
    })
  })
  it("does not invent amounts before cost was registered", () => {
    const s = make()
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), versions.slice(1)),
    ).toMatchObject({ total: null, covered: 1, orders: { "1": null, "2": 24 } })
  })
  it("does not use parent cost for variations", () => {
    const s = make(123)
    expect(summarizeProductCosts(s, summarizeCompleted(s, shipments), versions)).toMatchObject({
      total: null,
      covered: 0,
    })
  })
})
it("applies the default rules and SKU overrides without multiplying Flex by item quantity", () => {
  const s = make()
  const facts = new Map([
    ["1", { status: "delivered", cost: 10, logisticType: "self_service" }],
    ["2", { status: "delivered", cost: 5, logisticType: "fulfillment" }],
  ])
  const result = summarizeProductCosts(
    s,
    summarizeCompleted(s, facts),
    [{ ...versions[0], packaging: 3 }, versions[1]],
    [{ validFrom: "2026-12-01", packaging: 1, packagingFull: 0.5, taxRate: 4, flexCost: 8 }],
    [{ shipmentId: "1", credit: 0 }],
  )
  expect(result).toMatchObject({
    total: 44,
    packaging: 7,
    taxes: 8,
    flex: 8,
    details: { "1": { packaging: 6, flex: 8, taxes: 4 }, "2": { packaging: 1, flex: 0, taxes: 4 } },
  })
})

describe("Vigência do custo de estoque", () => {
  const receipt = {
    itemId: "MLB123",
    sku: "A",
    validFrom: "2026-12-10",
    unitCost: 20,
    effectiveAt: Date.parse("2026-12-10T09:00:00-03:00"),
  }
  it("edição retroativa preserva a média posterior e as exceções de embalagem", () => {
    const s = make()
    const result = summarizeProductCosts(s, summarizeCompleted(s, shipments), [
      { ...versions[0], updatedAt: Date.parse("2026-12-23T17:00:00Z"), packaging: 0.75 },
      receipt,
    ])
    expect(result.orders).toEqual({ "1": 20, "2": 40 })
    expect(result.packaging).toBe(3)
  })
  it("usa o ajuste manual com vigência posterior à média e desconsidera desvinculação anterior", () => {
    const s = make()
    const manual = { ...versions[1], validFrom: "2026-12-11", unitCost: 19 }
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), [receipt, manual]).orders["2"],
    ).toBe(38)
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), [
        receipt,
        { ...receipt, detached: true, effectiveAt: receipt.effectiveAt + 1000 },
      ]).orders["2"],
    ).toBeNull()
  })
  it("separa variações do mesmo anúncio e exige correspondência de SKU", () => {
    const s = make(123)
    const financial = summarizeCompleted(s, shipments)
    const variation = { ...receipt, variationId: "123" }
    const result = summarizeProductCosts(s, financial, [
      ...versions,
      variation,
      { ...receipt, unitCost: 500, variationId: "456" },
    ])
    expect(result.orders).toEqual({ "1": null, "2": 40 })
    expect(summarizeProductCosts(s, financial, [{ ...variation, sku: "OUTRO" }]).covered).toBe(0)
    expect(summarizeProductCosts(make(), financial, [variation]).covered).toBe(0)
  })
  it("mantém o custo anterior apenas nas vendas anteriores a uma entrada sem preço", () => {
    const s = make()
    const result = summarizeProductCosts(s, summarizeCompleted(s, shipments), [
      versions[0],
      { ...receipt, pending: true, unitCost: 0 },
    ])
    expect(result.orders).toEqual({ "1": 20, "2": null })
    expect(result.pendingDays).toEqual(["2026-12-15"])
    expect(result.total).toBeNull()
  })
})

it("agrupa apenas linhas pendentes de entregues pelo anúncio, variação e SKU e conta pedidos únicos", () => {
  const line = (id: string, sku: string, variation_id?: number) => ({
    quantity: 1,
    unit_price: 40,
    sale_fee: 3,
    item: { id, title: "Produto " + id, seller_sku: sku, variation_id },
  })
  const sales = summarizeSales(
    "2026-12",
    [
      [line("MLB123", "A"), line("MLB456", "B", 10), line("MLB456", "B", 10)],
      [line("MLB456", "B", 10), line("MLB456", "B", 20), line("MLB456", "C", 20)],
      [line("MLB999", "D")],
    ].map((items, i) => ({
      id: i + 1,
      status: "paid",
      shipping: { id: i + 1 },
      date_created: "2026-12-0" + (i + 2) + "T02:00:00Z",
      currency_id: "BRL",
      total_amount: items.length * 40,
      order_items: items,
    })),
    true,
  )
  const f = summarizeCompleted(
    sales,
    new Map([...shipments, ["3", { status: "shipped", cost: 6 }]]),
  )
  const uncovered = summarizeProductCosts(sales, f, versions)
  expect(uncovered.missingByListing).toMatchObject([
    {
      itemId: "MLB456",
      sku: "B",
      variationId: "10",
      orderCount: 2,
      firstDate: "2026-12-01",
      lastDate: "2026-12-02",
      checkLink: true,
    },
    { itemId: "MLB456", sku: "B", variationId: "20", orderCount: 1, firstDate: "2026-12-02" },
    { itemId: "MLB456", sku: "C", variationId: "20", orderCount: 1, firstDate: "2026-12-02" },
  ])
  expect(uncovered.missingByListing[0]).not.toHaveProperty("orders")
  expect(summarizeProductCosts(sales, f, null).missingByListing).toEqual([])
})

it("não inclui a versão manual de outro SKU no piso de custo ou imposto da venda", () => {
  const sales = make()
  const result = summarizeProductCosts(sales, summarizeCompleted(sales, shipments), [
    { ...versions[0], sku: "B", taxRate: 4 },
  ])
  expect(result.dailyTotals["2026-12-05"]).toMatchObject({
    merchandise: null,
    taxes: null,
    merchandiseFloor: 0,
    taxesFloor: 0,
  })
  expect(result.missingByListing).toMatchObject([{ sku: "A", orderCount: 2, checkLink: true }])
})

describe("Custo mensal de logística antes do crédito Flex", () => {
  const sales = summarizeSales(
    "2026-12",
    [11, 11, 22, 33, 44, 55].map((shipmentId, index) => ({
      id: index + 1,
      status: "paid",
      shipping: { id: shipmentId },
      date_created: "2026-12-07T13:00:00-03:00",
      currency_id: "BRL",
      total_amount: 100,
      order_items: [
        {
          quantity: 2,
          unit_price: 50,
          sale_fee: 5,
          item: { id: index === 1 ? "MLB456" : "MLB123" },
        },
      ],
    })),
    true,
  )
  const flex = { status: "delivered", cost: 0, logisticType: "self_service" }
  const facts = new Map([
    ["11", flex],
    ["22", flex],
    ["33", { ...flex, logisticType: "turbo" }],
    ["44", { ...flex, logisticType: "fulfillment" }],
    ["55", { ...flex, status: "shipped" }],
  ])
  const financial = summarizeCompleted(sales, facts)
  const listings = [versions[0], { ...versions[0], itemId: "MLB456" }]
  const rules = [{ validFrom: "2026-12-01", packaging: 0.5, taxRate: 4, flexCost: 12.9 }]
  const turbo = { shipmentId: "33", contract: 6.15 }

  it("conta o pacote compartilhado uma vez e conserva os créditos confirmados dos demais envios", () => {
    for (const shipmentId of ["11", "22"]) {
      const result = summarizeProductCosts(sales, financial, listings, rules, [
        turbo,
        { shipmentId, credit: 3.99 },
      ])
      // Flex confirmado 8,91 + Flex a conferir 12,90 + Turbo 6,15.
      expect(result).toMatchObject({
        delivered: 5,
        flex: null,
        flexBeforeCredit: 27.96,
        missingFlexCredits: 1,
        missingContracts: 0,
        dailyTotals: { "2026-12-07": { flex: null } },
      })
    }
    expect(summarizeProductCosts(sales, financial, listings, rules, [turbo])).toMatchObject({
      flex: null,
      flexBeforeCredit: 31.95,
      missingFlexCredits: 2,
      missingContracts: 0,
    })
  })

  it("aceita crédito confirmado de zero e remove a prévia quando todos foram conferidos", () => {
    const result = summarizeProductCosts(sales, financial, listings, rules, [
      turbo,
      { shipmentId: "11", credit: 0 },
      { shipmentId: "22", credit: 3.99 },
    ])
    expect(result).toMatchObject({
      flex: 27.96,
      flexBeforeCredit: null,
      missingFlexCredits: 0,
      missingContracts: 0,
      dailyTotals: { "2026-12-07": { flex: 27.96 } },
    })
  })

  it("bloqueia a prévia para contratos diferentes no mesmo pacote até o ajuste por envio", () => {
    const conflicting = [listings[0], { ...listings[1], flexCost: 18 }]
    const adjustment = { shipmentId: "11", credit: 3.99 }
    expect(
      summarizeProductCosts(sales, financial, conflicting, rules, [turbo, adjustment]),
    ).toMatchObject({
      flex: null,
      flexBeforeCredit: null,
      missingFlexCredits: 1,
      missingContracts: 1,
    })
    expect(
      summarizeProductCosts(sales, financial, conflicting, rules, [
        turbo,
        { ...adjustment, contract: 13.91 },
      ]),
    ).toMatchObject({
      flex: null,
      flexBeforeCredit: 28.97,
      missingFlexCredits: 1,
      missingContracts: 0,
    })
  })

  it("bloqueia o cálculo se faltar só o contrato Turbo, sem pedir um crédito Turbo", () => {
    expect(
      summarizeProductCosts(sales, financial, listings, null, [
        { shipmentId: "11", contract: 12.9, credit: 3.99 },
        { shipmentId: "22", contract: 12.9 },
      ]),
    ).toMatchObject({
      flex: null,
      flexBeforeCredit: null,
      missingContracts: 1,
      missingFlexCredits: 1,
    })
  })

  it("conta apenas contratos de entregas distintas e não antecipa um período incompleto", () => {
    expect(summarizeProductCosts(sales, financial, listings, null, [turbo])).toMatchObject({
      flex: null,
      flexBeforeCredit: null,
      missingContracts: 2,
    })
    const partial = { ...sales, complete: false }
    expect(
      summarizeProductCosts(partial, summarizeCompleted(partial, facts), listings, rules, [turbo]),
    ).toMatchObject({ flex: null, flexBeforeCredit: null })
  })
})

describe("Prévia de impostos no início do mês", () => {
  const first = { validFrom: "2026-12-10", packaging: 0.5, taxRate: 4, flexCost: 12.9 }
  const later = { ...first, validFrom: "2026-12-15", taxRate: 7 }
  const nextMonth = { ...first, validFrom: "2027-01-01", taxRate: 8 }

  it("aplica a primeira alíquota só às linhas sem taxa e preserva exceções, zero e vigências posteriores", () => {
    const sales = make()
    const early = sales.recent.find((order) => order.id === "1")!
    early.items = [
      { quantity: 2, unit_price: 25.12, sale_fee: 2, item: { id: "MLB123" } },
      { quantity: 1, unit_price: 21.1, sale_fee: 3, item: { id: "MLB456" } },
      { quantity: 1, unit_price: 28.66, sale_fee: 3, item: { id: "MLB789" } },
    ]
    const costs = [
      ...versions,
      { ...versions[0], itemId: "MLB456", taxRate: 8 },
      { ...versions[0], itemId: "MLB789", taxRate: 0 },
    ]
    const result = summarizeProductCosts(sales, summarizeCompleted(sales, shipments), costs, [
      nextMonth,
      later,
      first,
      { ...first, validFrom: "2026-12-01", taxRate: null },
    ])
    // Em 05/12, R$ 2,01 de prévia e R$ 1,69 apurado. Em 15/12, R$ 7 já apurados.
    expect(result).toMatchObject({
      taxPreview: { rate: 4, validFrom: "2026-12-10", total: 10.7 },
      taxes: null,
      details: { "1": { taxes: null }, "2": { taxes: 7 } },
      dailyTotals: {
        "2026-12-05": { taxes: null, taxesFloor: 1.69 },
        "2026-12-15": { taxes: 7, taxesFloor: 7 },
      },
    })
  })

  it("aceita uma alíquota inicial de zero e não inclui pedidos em trânsito", () => {
    const sales = make()
    const facts = new Map(shipments)
    facts.set("2", { status: "shipped", cost: 5 })
    expect(
      summarizeProductCosts(sales, summarizeCompleted(sales, facts), versions, [
        later,
        { ...first, taxRate: 0 },
      ]),
    ).toMatchObject({
      taxes: null,
      taxPreview: { rate: 0, validFrom: "2026-12-10", total: 0 },
    })
  })

  it("não retroage uma regra do mês seguinte nem inventa uma alíquota ausente", () => {
    const sales = make()
    const financial = summarizeCompleted(sales, shipments)
    for (const rules of [[], [nextMonth], [{ ...first, taxRate: null }, nextMonth]]) {
      expect(summarizeProductCosts(sales, financial, versions, rules)).toMatchObject({
        taxes: null,
        taxPreview: null,
      })
    }
  })

  it("não apresenta prévia se os impostos das entregas já estão apurados", () => {
    const sales = make()
    const financial = summarizeCompleted(sales, shipments)
    expect(
      summarizeProductCosts(sales, financial, versions, [
        { ...first, validFrom: "2026-11-30", taxRate: 0 },
        first,
      ]),
    ).toMatchObject({ taxes: 4, taxPreview: null })
    const facts = new Map(shipments)
    facts.set("1", { status: "shipped", cost: 10 })
    expect(
      summarizeProductCosts(sales, summarizeCompleted(sales, facts), versions, [first]),
    ).toMatchObject({ taxes: 4, taxPreview: null })
  })

  it("não ignora entregas sem itens na soma mensal", () => {
    const sales = make()
    const early = sales.recent.find((order) => order.id === "1")!
    early.items = []
    early.itemsComplete = false
    expect(
      summarizeProductCosts(sales, summarizeCompleted(sales, shipments), versions, [first]),
    ).toMatchObject({ taxes: null, taxPreview: null })
  })

  it("não preenche uma lacuna posterior à primeira alíquota do mês", () => {
    const sales = make()
    expect(
      summarizeProductCosts(sales, summarizeCompleted(sales, shipments), versions, [
        { ...first, validFrom: "2026-12-01" },
        { ...later, taxRate: null },
      ]),
    ).toMatchObject({ taxes: null, taxPreview: null })
  })

  it("não calcula a prévia de um período incompleto", () => {
    const sales = { ...make(), complete: false }
    expect(
      summarizeProductCosts(sales, summarizeCompleted(sales, shipments), versions, [first]),
    ).toMatchObject({ taxes: null, taxPreview: null })
  })

  it.each(["quantity", "unit_price"] as const)(
    "não estima se faltar %s em uma entrega, mesmo já tendo regra",
    (field) => {
      for (const id of ["1", "2"]) {
        const sales = make()
        sales.recent.find((order) => order.id === id)!.items[0][field] = null
        expect(
          summarizeProductCosts(sales, summarizeCompleted(sales, shipments), versions, [first]),
        ).toMatchObject({ taxes: null, taxPreview: null })
      }
    },
  )
})

it("aplica a faixa mensal à margem e conserva a exceção manual de cada SKU", () => {
  const sales = make()
  const f = summarizeCompleted(sales, shipments)
  const rules = [{ validFrom: "2026-12-01", packaging: 0.5, flexCost: 0, taxRate: 4 }]
  const result = summarizeProductCosts(
    sales,
    f,
    [versions[0], { ...versions[1], taxRate: 0 }],
    rules,
    [],
    5.25,
  )
  expect(result.details["1"].taxes).toBe(5.25)
  expect(result.details["2"].taxes).toBe(0)
  expect(result.taxes).toBe(5.25)
  expect(rules[0].taxRate).toBe(4)
})
