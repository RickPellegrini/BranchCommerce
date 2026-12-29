import { describe, it, expect } from "vitest"
import { summarizeSales } from "../mercadolivre/workspace-sales-summary"
import { summarizeCompleted } from "../mercadolivre/completed-sales"
import { summarizeProductCosts } from "../mercadolivre/product-costs"
import { reconcileDreCash } from "./dre-reconciliation"
import { previousMonth, reconcileStatement, salesStatement, statementCsv } from "./dre-statement"

const categories = [
  { _id: "in", kind: "income" as const, name: "Vendas" },
  { _id: "out", kind: "expense" as const, name: '=1;"Compras"' },
]
const expense = { kind: "expense", categoryId: "out", amount: 100 } as const
const income = { kind: "income", categoryId: "in", amount: 200 } as const
const credit = { ...expense, paymentMethod: "credit", payStatus: "paid" } as const
const invoice = { _id: "invoice", type: "card" }
const bills = [invoice, { _id: "tax", type: "tax" }]
const month = "2024-12"
function summary(logisticType = "fulfillment", credit?: number, taxRate: number | null = 4) {
  const sales = summarizeSales(
    month,
    [
      {
        id: "20",
        status: "paid",
        shipping: { id: "1" },
        date_created: "2024-12-04T16:00:00Z",
        currency_id: "BRL",
        total_amount: 200,
        order_items: [{ quantity: 1, unit_price: 200, sale_fee: 20, item: { id: "MLB4444" } }],
      },
    ],
    true,
  )
  const financial = summarizeCompleted(
    sales,
    new Map([["1", { status: "delivered", cost: 10, logisticType }]]),
  )
  const productCosts = summarizeProductCosts(
    sales,
    financial,
    [{ itemId: "MLB4444", unitCost: 50, validFrom: month + "-01" }],
    [{ validFrom: month + "-01", packaging: 0.5, taxRate, flexCost: 12.9 }],
    credit == null ? [] : [{ shipmentId: "1", credit }],
  )
  return {
    ...sales,
    organizationId: "o",
    month,
    fetchedAt: "2024-12-31T12:00:00Z",
    financial,
    productCosts,
  }
}
const totals = [{ period: month, merchandise: 999, taxes: 888, other: 1.5 }]

describe("DRE e caixa", () => {
  it("separa a principal de revenda, encargos e consumo com pagamentos parciais sem incluir a parcela outra vez", () => {
    const result = reconcileDreCash(
      [
        { ...credit, payableId: "invoice" },
        { ...credit, payStatus: "pending" },
        { ...expense, payableId: "invoice", amount: 60, stockCents: 6000 },
        { ...expense, payableId: "invoice", amount: 62.55, stockCents: 4000, feeCents: 265 },
        { ...expense, payableId: "tax", amount: 9 },
      ],
      categories,
      bills,
    )
    expect(result.groups.map((g) => [g.source, g.amount])).toEqual([
      ["Encargos de cartão", 2.65],
      ["Fatura ou reembolso", 19.9],
    ])
    expect(result.excluded).toEqual(
      expect.arrayContaining([
        { reason: "stock", amount: 100, count: 2 },
        { reason: "tax", amount: 9, count: 1 },
        { reason: "linked", amount: 100, count: 1 },
        { reason: "pending", amount: 100, count: 1 },
      ]),
    )
    expect(result.needsReview).toBe(false)
  })
  it("impede somar vendas ML do caixa com o faturamento e preserva entradas manuais da mesma categoria", () => {
    const r = reconcileDreCash(
      [income, { ...income, externalSource: "mercado_livre" }],
      categories,
      [],
    )
    expect(r.groups).toMatchObject([{ amount: 200, count: 1 }])
    expect(r.excluded).toEqual([{ reason: "marketplace", amount: 200, count: 1 }])
  })
  it("não inventa vínculos pelo valor e bloqueia créditos avulsos conflitantes e lançamentos inconsistentes", () => {
    const a = reconcileDreCash(
      [
        credit,
        { ...expense, payableId: "invoice" },
        { ...expense, payableId: "outro" },
        { ...expense, feeCents: 11000 },
      ],
      categories,
      bills,
    )
    expect(a.groups).toMatchObject([{ amount: 100, source: "Fatura ou reembolso" }])
    expect(a.needsReview).toBe(true)
    expect(a.excluded).toMatchObject([
      { reason: "review", amount: 100 },
      { reason: "invalid", count: 2 },
    ])
    expect(reconcileDreCash([credit], categories, []).groups).toMatchObject([
      { amount: 100, source: "Parcela paga avulsa" },
    ])
  })
  it("mantém fonte por custo, soma em centavos e não substitui pendências por zero", () => {
    const current = summary()
    expect(salesStatement(current, month, totals)).toMatchObject({
      known: 90,
      total: 90,
      profit: 110,
      margin: 55,
    })
    expect(salesStatement(current, month, [])).toMatchObject({
      total: null,
      profit: null,
      margin: null,
      missingCosts: [{ label: "Outras despesas / Ads" }],
    })
    const noPackaging = { ...current, productCosts: { ...current.productCosts, packaging: null } }
    expect(salesStatement(noPackaging, month, totals).profit).toBeNull()
    expect(previousMonth("2025-01")).toBe(month)
  })
  it("calcula apenas com a conferência válida, separa rascunhos e mantém o CSV seguro", () => {
    const lines = salesStatement(summary(), month, totals)
    const groups = reconcileDreCash([{ ...expense, amount: 19.9 }, income], categories, [])
    const reconciliation = { ...groups, selected: [groups.groups[0].id], revision: 1, stale: false }
    const cash = { income: 200, expense: 19.9, result: 180.1, reconciliation }
    expect(reconcileStatement(lines, cash)).toMatchObject({ adjustment: -19.9, operating: 90.1 })
    expect(reconcileStatement(lines, cash, [])).toMatchObject({ operating: null, estimate: 110 })
    expect(reconcileStatement(lines, { ...cash, reconciliation: null }).operating).toBeNull()
    for (const change of [{ stale: true }, { revision: 0 }, { needsReview: true }]) {
      const changed = { ...cash, reconciliation: { ...reconciliation, ...change } }
      expect(reconcileStatement(lines, changed).operating).toBeNull()
      expect(statementCsv(month, lines, changed)).toContain('"Resultado gerencial";Pendente;')
    }
    const csv = statementCsv(month, lines, cash)
    expect(csv).toContain('"Resultado gerencial";90,10;')
    expect(csv).toContain('"\'=1;""Compras""";-19,90;')
    expect(csv).toContain('"Vendas";200,00;"Caixa";"Fora da DRE"')
  })
})

describe("Fechamento por campo na DRE", () => {
  const withoutRate = () => summary("fulfillment", undefined, null)

  it("aceita apenas impostos no mês sem preencher Ads ou mudar o custo automático", () => {
    const result = salesStatement(withoutRate(), month, [{ period: month, taxes: 6.21 }])
    expect(result).toMatchObject({
      known: 86.71,
      total: null,
      profit: null,
      conflicts: [],
      missingCosts: [{ label: "Outras despesas / Ads", value: null }],
    })
    expect(result.breakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Mercadorias", value: 50, source: "Custos dos produtos" }),
        expect.objectContaining({
          label: "Impostos",
          value: 6.21,
          source: "Total mensal informado",
        }),
      ]),
    )
    // Um valor do mês não deve ser lançado outra vez como custo do dia.
    expect(result.chartDays[3].profit).toBeNull()
  })

  it("aceita apenas Ads e mantém impostos pendentes quando não há alíquota", () => {
    const ads = [{ period: month, other: 2.4 }]
    expect(salesStatement(summary(), month, ads)).toMatchObject({
      total: 90.9,
      profit: 109.1,
      missingCosts: [],
    })
    expect(salesStatement(withoutRate(), month, ads)).toMatchObject({
      known: 82.9,
      total: null,
      profit: null,
      missingCosts: [{ label: "Impostos", value: null }],
    })
  })

  it("diferencia zero confirmado de campo ausente e mantém a prioridade da alíquota vigente", () => {
    const zero = [{ period: month, taxes: 0, other: 0 }]
    expect(salesStatement(withoutRate(), month, zero)).toMatchObject({ total: 80.5, profit: 119.5 })
    expect(salesStatement(summary(), month, zero)).toMatchObject({ total: 88.5, profit: 111.5 })
    expect(salesStatement(withoutRate(), month, [{ period: month, other: 0 }]).profit).toBeNull()
  })

  it("não infere Ads zero em um mês sem entregas ou em um registro vazio", () => {
    const sales = summarizeSales(month, [], true)
    const financial = summarizeCompleted(sales, new Map())
    const empty = {
      ...summary(),
      ...sales,
      financial,
      productCosts: summarizeProductCosts(sales, financial, []),
    }
    expect(salesStatement(empty, month, [{ period: month, taxes: 0 }])).toMatchObject({
      profit: null,
      missingCosts: [{ label: "Outras despesas / Ads" }],
    })
    expect(salesStatement(empty, month, [{ period: month, other: 0 }]).profit).toBe(0)
    expect(
      salesStatement(summary(), month, [
        { period: month + "-01" },
        { period: month + "-04", other: 0 },
      ]).profit,
    ).toBe(111.5)
  })

  it("libera a prévia Flex só após completar os demais campos, sem fechar o lucro oficial", () => {
    const data = { ...summary("self_service", undefined, null), flexCreditsAvailable: true }
    const tax = { period: month, taxes: 6.21 }
    expect(salesStatement(data, month, [tax])).toMatchObject({ beforeCredit: null, profit: null })
    expect(salesStatement(data, month, [tax, { period: month + "-04", other: 0 }])).toMatchObject({
      beforeCredit: { logistics: 12.9, total: 99.61, profit: 100.39 },
      profit: null,
      total: null,
      missingCosts: [{ label: "Logística própria Flex / Turbo" }],
    })
  })
})

describe("Cálculo comum da DRE e do gráfico diário", () => {
  function mixed() {
    const sales = summarizeSales(
      month,
      [1, 2].map((day) => ({
        id: String(day),
        status: "paid",
        shipping: { id: String(day) },
        date_created: month + "-0" + day + "T15:00:00Z",
        currency_id: "BRL",
        total_amount: 200,
        order_items: [{ quantity: 1, unit_price: 200, sale_fee: 0, item: { id: "MLB100" + day } }],
      })),
      true,
    )
    const financial = summarizeCompleted(
      sales,
      new Map(
        ["1", "2"].map((id) => [id, { status: "delivered", cost: 0, logisticType: "fulfillment" }]),
      ),
    )
    const productCosts = summarizeProductCosts(
      sales,
      financial,
      [{ itemId: "MLB1001", unitCost: 100, validFrom: month + "-01", taxRate: 0 }],
      [{ validFrom: month + "-01", packaging: 0, taxRate: null, flexCost: null }],
    )
    return { ...summary(), ...sales, financial, productCosts }
  }
  const costs = [
    { period: month + "-01", merchandise: 0, taxes: 0, other: 0 },
    { period: month + "-02", merchandise: 50, taxes: 0, other: 0 },
  ]
  it("usa os custos automáticos disponíveis em cada dia e o total manual só nos dias sem cobertura", () => {
    const result = salesStatement(mixed(), month, costs)
    expect(result.profit).toBe(250)
    expect(result.chartDays.slice(0, 2).map((d) => d.profit)).toEqual([100, 150])
    expect(result.breakdown[0].value).toBe(150)
    expect(result.chartDays.reduce((n, d) => n + (d.profit ?? 0), 0)).toBe(result.profit)
    expect(result.conflicts).toEqual([])
  })
  it("soma impostos mistos e despesas em centavos e suspende um fechamento mensal conflitante", () => {
    const input = [
      { ...costs[0], taxes: 20, other: 0.1 },
      { ...costs[1], taxes: 3.45, other: 0.2 },
    ]
    const result = salesStatement(mixed(), month, input)
    expect(result.total).toBe(153.75)
    expect(result.profit).toBe(246.25)
    expect(result.chartDays.slice(0, 2).map((d) => d.profit)).toEqual([99.9, 146.35])
    const all = [...input, { period: month, merchandise: 50, taxes: 3.45, other: 0.3 }]
    expect(salesStatement(mixed(), month, all)).toMatchObject({
      profit: null,
      conflicts: ["Mercadorias"],
    })
    all[2].merchandise = 150
    expect(salesStatement(mixed(), month, all)).toMatchObject({ profit: 246.25, conflicts: [] })
    expect(salesStatement(mixed(), month, input.slice(0, 1)).profit).toBeNull()
  })
  it("soma dias por campo mesmo com um fechamento mensal só de impostos", () => {
    const input = [
      { period: month, taxes: 9.65 },
      { period: month + "-01", other: 0.1 },
      { period: month + "-02", merchandise: 50, other: 0.2 },
    ]
    const result = salesStatement(mixed(), month, input)
    expect(result).toMatchObject({ total: 159.95, profit: 240.05, conflicts: [] })
    expect(result.chartDays.slice(0, 2).map((d) => d.profit)).toEqual([99.9, null])
    expect(result.breakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Mercadorias", value: 150 }),
        expect.objectContaining({
          label: "Outras despesas / Ads",
          value: 0.3,
          source: "Soma diária informada",
        }),
      ]),
    )
    expect(
      salesStatement(mixed(), month, [
        input[0],
        input[1],
        { period: month + "-02", merchandise: 50 },
      ]),
    ).toMatchObject({ profit: null, missingCosts: [{ label: "Outras despesas / Ads" }] })
  })

  it("conserva apenas o conflito do campo informado e não deixa faltas diárias virarem zero", () => {
    const days = [
      { period: month + "-01", other: 0.1 },
      { period: month + "-02", merchandise: 50, other: 0.2, taxes: 0 },
    ]
    expect(salesStatement(mixed(), month, [{ period: month, other: 0.31 }, ...days])).toMatchObject(
      {
        conflicts: ["Outras despesas / Ads"],
        missingCosts: [{ label: "Outras despesas / Ads" }],
        profit: null,
      },
    )
    expect(salesStatement(mixed(), month, [{ period: month, other: 0.3 }, ...days])).toMatchObject({
      conflicts: [],
      profit: 249.7,
    })
    expect(
      salesStatement(mixed(), month, [
        { period: month, other: 0.3 },
        { period: month + "-02", merchandise: 50 },
      ]),
    ).toMatchObject({ profit: null, missingCosts: [{ label: "Impostos" }] })
  })

  it("não deixa um zero manual ocultar um recebimento pendente", () => {
    const data = mixed()
    data.productCosts.pendingDays = [month + "-02"]
    const result = salesStatement(data, month, costs)
    expect(result.chartDays[1].profit).toBeNull()
    expect(result.breakdown[0]).toMatchObject({ value: null, source: "Recebimento a conferir" })
    expect(result.profit).toBeNull()
  })
})

describe("Custos parciais dentro de um dia", () => {
  const date = month + "-01"
  const zero = { period: date, merchandise: 0, taxes: 0, other: 0 }
  function partial(group: "orders" | "items" | "days") {
    const items = ["MLB1001", "MLB1002"].map((id) => ({
      quantity: 1,
      unit_price: 200,
      sale_fee: 0,
      item: { id },
    }))
    const orders =
      group === "orders" ? items.map((item) => [item]) : group === "days" ? [items, items] : [items]
    const sales = summarizeSales(
      month,
      orders.map((lines, i) => ({
        id: i + 1,
        status: "paid",
        shipping: { id: i + 1 },
        date_created: (group === "days" && i > 0 ? month + "-02" : date) + "T12:00:00Z",
        currency_id: "BRL",
        total_amount: 200 * lines.length,
        order_items: lines,
      })),
      true,
    )
    const financial = summarizeCompleted(
      sales,
      new Map(
        ["1", "2"].map((id) => [id, { status: "delivered", cost: 0, logisticType: "fulfillment" }]),
      ),
    )
    const productCosts = summarizeProductCosts(
      sales,
      financial,
      [{ itemId: "MLB1001", unitCost: 100, validFrom: date, taxRate: 4 }],
      [{ validFrom: date, packaging: 0, taxRate: null, flexCost: null }],
    )
    return { ...summary(), ...sales, financial, productCosts }
  }
  it.each(["orders", "items"] as const)(
    "impede reduzir valores conhecidos de pedidos e itens no mesmo dia (%s)",
    (group) => {
      const data = partial(group)
      expect(data.productCosts.dailyTotals[date]).toMatchObject({
        merchandise: null,
        taxes: null,
        merchandiseFloor: 100,
        taxesFloor: 8,
      })
      for (const period of [date, month]) {
        const result = salesStatement(data, month, [{ ...zero, period }])
        expect(result).toMatchObject({
          profit: null,
          conflicts: ["Mercadorias", "Impostos"],
          missingCosts: [{ label: "Mercadorias" }, { label: "Impostos" }],
        })
        expect(result.chartDays[0].profit).toBeNull()
        expect(
          salesStatement(data, month, [{ ...zero, period, merchandise: 100, taxes: 8 }]),
        ).toMatchObject({
          profit: 292,
          conflicts: [],
        })
      }
    },
  )
  it("protege o piso por item mesmo quando o lançamento só informa impostos", () => {
    for (const period of [month, date]) {
      const result = salesStatement(partial("items"), month, [{ period, taxes: 7.99 }])
      expect(result).toMatchObject({
        conflicts: ["Impostos"],
        missingCosts: [
          { label: "Mercadorias" },
          { label: "Impostos" },
          { label: "Outras despesas / Ads" },
        ],
        profit: null,
      })
    }
  })

  it("preserva o maior total diário junto ao piso do dia sem complemento no fechamento do mês", () => {
    const data = partial("days")
    const first = { ...zero, merchandise: 125, taxes: 10 }
    const monthly = { ...zero, period: month, merchandise: 224.99, taxes: 17.99 }
    expect(salesStatement(data, month, [first, monthly])).toMatchObject({
      profit: null,
      conflicts: ["Mercadorias", "Impostos"],
    })
    expect(
      salesStatement(data, month, [first, { ...monthly, merchandise: 225, taxes: 18 }]),
    ).toMatchObject({
      profit: 557,
      conflicts: [],
    })
  })
})

describe("Prévia da DRE antes do crédito Flex", () => {
  const pending = () => ({ ...summary("self_service"), flexCreditsAvailable: true })

  it("mantém a prévia separada do resultado oficial, do gráfico e da conciliação de caixa", () => {
    const statement = salesStatement(pending(), month, totals)
    expect(statement).toMatchObject({
      known: 90,
      beforeCredit: { total: 102.9, profit: 97.1, margin: 48.55 },
      missingCosts: [{ label: "Logística própria Flex / Turbo" }],
      total: null,
      profit: null,
      margin: null,
    })
    expect(statement.chartDays[3].profit).toBeNull()
    const cash = {
      income: 0,
      expense: 0,
      result: 0,
      reconciliation: {
        ...reconcileDreCash([], categories, []),
        selected: [],
        stale: false,
        revision: 1,
      },
    }
    expect(reconcileStatement(statement, cash)).toMatchObject({
      estimate: null,
      operating: null,
    })
    expect(statementCsv(month, statement, cash)).toContain('"Resultado das vendas";Pendente;')
  })

  it("mostra os ajustes confirmados enquanto falta o repasse, sem fechar o CSV", () => {
    const statement = salesStatement(pending(), month, totals)
    const audit = reconcileDreCash([{ ...expense, amount: 250 }], categories, [])
    const reconciliation = { ...audit, selected: [audit.groups[0].id], revision: 1, stale: false }
    const cash = { income: 0, expense: 250, result: -250, reconciliation }
    expect(reconcileStatement(statement, cash)).toMatchObject({
      partialOperating: -152.9,
      operating: null,
      estimate: null,
    })
    expect(statementCsv(month, statement, cash)).toContain('"Resultado gerencial";Pendente;')
    expect(reconcileStatement(statement, cash, []).partialOperating).toBeNull()
    for (const invalid of [
      { stale: true },
      { revision: 0 },
      { needsReview: true },
      { selected: ["fora"] },
    ]) {
      expect(
        reconcileStatement(statement, {
          ...cash,
          reconciliation: { ...reconciliation, ...invalid },
        }).partialOperating,
      ).toBeNull()
    }
  })

  it("aceita logística de zero na prévia sem transformar o crédito pendente em zero", () => {
    const data = pending()
    const productCosts = { ...data.productCosts, flexBeforeCredit: 0 }
    expect(salesStatement({ ...data, productCosts }, month, totals)).toMatchObject({
      beforeCredit: { total: 90, profit: 110, margin: 55 },
      profit: null,
      total: null,
    })
  })

  it("substitui a prévia pelo resultado oficial ao confirmar o crédito", () => {
    const confirmed = { ...summary("self_service", 3.49), flexCreditsAvailable: true }
    expect(salesStatement(confirmed, month, totals)).toMatchObject({
      beforeCredit: null,
      total: 99.41,
      profit: 100.59,
      margin: 50.295,
      missingCosts: [],
    })
  })

  it("exige consulta de créditos disponível, período completo e custo de logística conhecido", () => {
    const data = pending()
    for (const input of [
      summary("self_service"),
      { ...data, flexCreditsAvailable: false },
      { ...data, financial: { ...data.financial, complete: false } },
      { ...data, financial: { ...data.financial, gross: null } },
      { ...data, productCosts: { ...data.productCosts, flexBeforeCredit: null } },
    ]) {
      expect(salesStatement(input, month, totals)).toMatchObject({
        beforeCredit: null,
        profit: null,
      })
    }
  })

  it("bloqueia a prévia se faltar outra despesa ou houver recebimento pendente", () => {
    const data = pending()
    const { productCosts } = data
    for (const input of [
      { ...data, financial: { ...data.financial, freight: null } },
      { ...data, productCosts: { ...productCosts, packaging: null } },
      { ...data, productCosts: { ...productCosts, pendingDays: [month + "-04"] } },
    ]) {
      expect(salesStatement(input, month, totals)).toMatchObject({
        beforeCredit: null,
        profit: null,
      })
    }
    expect(salesStatement(data, month, [])).toMatchObject({ beforeCredit: null, profit: null })
  })
})
