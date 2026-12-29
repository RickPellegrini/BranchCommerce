import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/fiscal/faturador/route"
import { apiRoot } from "@/lib/mercadolivre/full-reader"

const mock = vi.hoisted(() => ({
  login: vi.fn(),
  current: vi.fn(),
  scope: vi.fn(),
  connection: vi.fn(),
  fetch: vi.fn(),
  check: vi.fn(),
  claim: vi.fn(),
  finish: vi.fn(),
  submit: vi.fn(),
}))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: mock.login }))
vi.mock("@/lib/store/server-key", () => ({ getStoreServerKey: () => "server-secret" }))
vi.mock("@/lib/mercadolivre/storage", () => ({ getValidMlConnection: mock.connection }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (getFunctionName(ref) === "organizations:getCurrent") return mock.current()
      if (getFunctionName(ref) === "fiscal:connection") return mock.scope(args)
      if (getFunctionName(ref) === "fiscal:issueCheck") return mock.check(args)
      throw Error("Consulta fora do escopo")
    },
    mutation: async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (getFunctionName(ref) === "fiscal:issueClaim") return mock.claim(args)
      if (getFunctionName(ref) === "fiscal:issueFinish") return mock.finish(args)
      throw Error("Gravação fora do escopo")
    },
  }),
}))
const issuer = "12345678000195"
const company = (role = "owner") => ({
  organization: { _id: "org" },
  membership: { authUserId: "operator", role },
  access: { gestao: true, hunter: true },
})
const order = {
  id: 555,
  seller: { id: 33 },
  shipping: { id: 88 },
  status: "paid",
  currency_id: "BRL",
  total_amount: 89.9,
  date_created: "2026-12-27T03:00:00Z",
  order_items: [{ item: { id: "MLB1234", title: "Furadeira" }, quantity: 1 }],
  buyer: { name: "sigiloso" },
}
const shipment = {
  id: 88,
  sender_id: 33,
  mode: "me2",
  logistic_type: "self_service",
  status: "ready_to_ship",
  substatus: "invoice_pending",
}
const invoice = {
  id: 10,
  issuer: { user_id: 33 },
  order_id: 555,
  status: "authorized",
  transaction_status: "authorized",
  fiscal_data: { transaction_type: "sale" },
  attributes: {
    invoice_key: "352612" + issuer + "55" + "1".repeat(22),
    status_code: 100,
    environment_type: "production",
  },
}
const inv = "/users/33/invoices/orders"
const invOrder = inv + "/555"
let data: Record<string, unknown>
const origin = "https://app.test"
const call = (changes: Record<string, unknown> = {}, source = origin) =>
  POST(
    new Request(origin + "/api/fiscal/faturador", {
      method: "POST",
      headers: { origin: source, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "check", organizationId: "org", orderId: "555", ...changes }),
    }),
  )
const issue = (ticket: string) => call({ action: "issue", ticket, confirm: true })
const prepare = async () => {
  const response = await call()
  expect(response.status).toBe(200)
  expect(response.headers.get("cache-control")).toContain("no-store")
  const result = await response.json()
  expect(result).toMatchObject({
    state: "ready",
    title: "Furadeira",
    amountCents: 8990,
    logistics: "Flex",
    ticket: expect.stringMatching(/^\d{13}\.[0-9a-f]{64}$/),
  })
  expect(JSON.stringify(result)).not.toMatch(/sigiloso|server-secret|test-token/)
  return result.ticket as string
}
describe("Faturador de venda assistida", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal("fetch", mock.fetch)
    vi.stubEnv("VERCEL_ENV", "production")
    vi.stubEnv("ML_NFE_PILOT_ORDER", undefined)
    mock.login.mockResolvedValue("operator")
    mock.current.mockResolvedValue(company())
    mock.scope.mockResolvedValue({ sellerId: "33", issuer, branch: true })
    mock.connection.mockResolvedValue({
      organizationId: "org",
      mlUserId: "33",
      accessToken: "test-token",
      expiresAt: Date.now() + 900000,
    })
    mock.check.mockResolvedValue({ revision: 1, blocked: null })
    mock.claim.mockResolvedValue({ attemptId: "attempt" })
    mock.finish.mockResolvedValue(null)
    data = {
      "/users/me": { id: 33, site_id: "MLB", identification: { type: "CNPJ", number: issuer } },
      "/orders/555": order,
      "/shipments/88": shipment,
      "/shipments/88/orders": [{ order_id: 555, seller_id: 33 }],
      "/can_invoice/items/MLB1234": {
        status: true,
        seller_id: "33",
        item_id: "MLB1234",
        variation_id: "",
      },
    }
    mock.submit.mockImplementation(() => {
      data[invOrder] = invoice
      return Response.json(invoice, { status: 201 })
    })
    mock.fetch.mockImplementation((url: string, init: RequestInit) => {
      if (!url.startsWith(apiRoot + "/")) throw Error("domínio inesperado")
      const path = url.slice(apiRoot.length)
      if (init.method === "POST") return mock.submit(path, init)
      if (path in data) return Response.json(data[path])
      return Response.json({}, { status: 404 })
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })
  it("consulta sem gravar, confere novamente, reserva e confirma por consulta separada", async () => {
    const ticket = await prepare()
    expect(mock.submit).not.toHaveBeenCalled()
    expect(mock.claim).not.toHaveBeenCalled()
    expect((await (await issue(ticket)).json()).state).toBe("confirmed")
    expect(mock.submit).toHaveBeenCalledExactlyOnceWith(
      inv,
      expect.objectContaining({
        body: JSON.stringify({ orders: [555] }),
        cache: "no-store",
        redirect: "error",
      }),
    )
    expect(mock.claim.mock.invocationCallOrder[0]).toBeLessThan(
      mock.submit.mock.invocationCallOrder[0],
    )
    expect(mock.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "confirmed", attemptId: "attempt" }),
    )
    expect(mock.fetch.mock.calls.at(-1)?.[0]).toBe(apiRoot + invOrder)
    expect((await (await issue(ticket)).json()).state).toBe("invoice")
    expect(mock.submit).toHaveBeenCalledTimes(1)
  })
  it.each([
    ["drop_off", "Agência"],
    ["xd_drop_off", "Agência"],
    ["cross_docking", "Coleta"],
  ])("confere os itens e emite com pendência oficial em %s", async (logistic_type, label) => {
    data["/shipments/88"] = { ...shipment, logistic_type }
    data["/users/me"] = {
      id: 33,
      site_id: "MLB",
      identification: { type: "CNPJ", number: "12.345.678/0001-95" },
    }
    data["/orders/555"] = {
      ...order,
      pack_id: 3,
      order_items: [
        ...order.order_items,
        { item: { id: "MLB2222", variation_id: 234, title: "Broca" }, quantity: 2 },
      ],
    }
    data["/packs/3"] = { id: 3, shipment: { id: 88 }, orders: [{ id: 555, seller_id: 33 }] }
    data["/can_invoice/items/MLB2222/variations/234"] = {
      status: true,
      seller_id: "33",
      item_id: "MLB2222",
      variation_id: "234",
    }
    const result = await (await call()).json()
    expect(result).toMatchObject({
      state: "ready",
      logistics: label,
      items: [
        { title: "Furadeira", itemId: "MLB1234", variationId: "", quantity: 1 },
        { title: "Broca", itemId: "MLB2222", variationId: "234", quantity: 2 },
      ],
    })
    expect(mock.submit).not.toHaveBeenCalled()
    expect((await (await issue(result.ticket)).json()).state).toBe("confirmed")
    expect(mock.submit).toHaveBeenCalledTimes(1)
  })
  it.each([
    [false, "production"],
    [undefined, "production"],
    [true, "preview"],
    [true, "development"],
    [true, undefined],
  ] as const)("nem mesmo o piloto habilita escopo inválido (%s, %s)", async (branch, env) => {
    const ticket = await prepare()
    vi.stubEnv("VERCEL_ENV", env)
    vi.stubEnv("ML_NFE_PILOT_ORDER", "org:33:" + issuer + ":555")
    mock.scope.mockResolvedValue({ sellerId: "33", issuer, branch })
    mock.check.mockClear()
    const check = await (await call()).json()
    expect(check.state).toBe("review")
    expect(check.ticket).toBeUndefined()
    expect((await issue(ticket)).status).toBe(403)
    expect(mock.check).not.toHaveBeenCalled()
    expect(mock.claim).not.toHaveBeenCalled()
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it("aceita a restrição opcional a uma única venda da Branch e rejeita forçar a empresa pelo corpo", async () => {
    vi.stubEnv("ML_NFE_PILOT_ORDER", "org:33:" + issuer + ":555")
    const ticket = await prepare()
    expect((await call({ action: "issue", confirm: true, ticket, branch: true })).status).toBe(400)
    expect(mock.submit).not.toHaveBeenCalled()
    expect((await (await issue(ticket)).json()).state).toBe("confirmed")
  })
  it("revê a empresa na conferência e no último instante antes do envio", async () => {
    const scope = { sellerId: "33", issuer, branch: true }
    mock.scope.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, branch: false })
    expect((await call()).status).toBe(403)
    const ticket = await prepare()
    mock.scope
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce({ ...scope, branch: false })
    expect((await issue(ticket)).status).toBe(403)
    expect(mock.claim).toHaveBeenCalledTimes(1)
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it.each([
    undefined,
    { type: "CNPJ", number: "12.***.***/0001-95" },
    { type: "CPF", number: "12345678901" },
    { type: "CNPJ", number: "12345678000196" },
  ])(
    "bloqueia o envio sem CNPJ confirmado e protege os dados do vendedor",
    async (identification) => {
      const ticket = await prepare()
      data["/users/me"] = { id: 33, site_id: "MLB", identification }
      const finding = await (await issue(ticket)).json()
      expect(finding.state).toBe("review")
      expect(finding.message).toContain("CNPJ")
      if (identification) expect(JSON.stringify(finding)).not.toContain(identification.number)
      expect(mock.claim).not.toHaveBeenCalled()
      expect(mock.submit).not.toHaveBeenCalled()
    },
  )
  it("não confirma o resultado sem vínculo explícito da nota com o pedido na nova consulta", async () => {
    const ticket = await prepare()
    mock.submit.mockImplementationOnce(() => {
      data[invOrder] = { ...invoice, order_id: undefined }
      return Response.json(invoice)
    })
    expect((await (await issue(ticket)).json()).state).toBe("uncertain")
    expect(mock.submit).toHaveBeenCalledTimes(1)
    expect(mock.finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: "uncertain" }))
  })
  it("ignora uma confirmação anterior se a logística passar a Full ou o Flex perder a pendência oficial", async () => {
    const ticket = await prepare()
    data["/shipments/88"] = { ...shipment, logistic_type: "fulfillment" }
    expect((await (await issue(ticket)).json()).state).toBe("full")
    data["/shipments/88"] = { ...shipment, substatus: null }
    expect((await (await issue(ticket)).json()).state).toBe("review")
    expect(mock.claim).not.toHaveBeenCalled()
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it("não reserva a venda se o pacote indicar outro vendedor", async () => {
    data["/orders/555"] = { ...order, pack_id: 3 }
    data["/packs/3"] = { id: 3, shipment: { id: 88 }, orders: [{ id: 555, seller: { id: 123 } }] }
    expect((await (await call()).json()).state).toBe("review")
    expect(mock.check).not.toHaveBeenCalled()
  })
  it("concilia resposta imediata sem atributos opcionais com consulta completa", async () => {
    const ticket = await prepare()
    mock.submit.mockImplementationOnce(() => {
      data[invOrder] = invoice
      return Response.json({
        ...invoice,
        attributes: { ...invoice.attributes, environment_type: null, status_code: null },
      })
    })
    expect((await (await issue(ticket)).json()).state).toBe("confirmed")
    expect(mock.submit).toHaveBeenCalledTimes(1)
  })
  it("bloqueia divergência de envio no objeto aninhado", async () => {
    data[invOrder] = { ...invoice, shipment: { id: 1234 } }
    expect((await (await call()).json()).state).toBe("review")
    expect(mock.claim).not.toHaveBeenCalled()
  })
  it("distingue pedido em preparação de Flex sem sinal de pendência", async () => {
    data["/shipments/88"] = { ...shipment, status: "handling" }
    expect((await (await call()).json()).message).toContain("preparação")
    data["/shipments/88"] = { ...shipment, substatus: null }
    expect((await (await call()).json()).message).toContain("Flex")
    expect(mock.claim).not.toHaveBeenCalled()
  })
  it("mantém em revisão quando falta o vínculo ou o carrinho é divergente", async () => {
    const fetchData = mock.fetch.getMockImplementation()!
    mock.fetch.mockImplementation((url: string, init: RequestInit) =>
      url.endsWith("/shipments/88/orders")
        ? new Response(null, { status: 204 })
        : fetchData(url, init),
    )
    expect((await (await call()).json()).state).toBe("review")
    mock.fetch.mockImplementation(fetchData)
    data["/shipments/88/orders"] = [{ order_id: 555, seller_id: 33, pack_id: 43 }]
    expect((await (await call()).json()).state).toBe("review")
    expect(mock.check).not.toHaveBeenCalled()
  })
  it("confere NF-e de venda Full pelo envio quando o pedido não retorna a nota", async () => {
    data["/shipments/88"] = { ...shipment, logistic_type: "fulfillment" }
    data["/users/33/invoices/shipments/88"] = {
      ...invoice,
      order_id: undefined,
      shipment: { id: 88 },
      items: [{ external_order_id: "555" }],
    }
    const result = await (await call()).json()
    expect(result).toMatchObject({ state: "invoice", logistics: "Full", orderId: "555" })
    expect(result.ticket).toBeUndefined()
    expect(mock.check).not.toHaveBeenCalled()
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it.each([
    ["pedido divergente", { order_id: 987 }],
    ["pedido ausente", { order_id: null }],
    ["outra venda no pacote", { items: [{ external_order_id: "321" }] }],
    ["remessa", { fiscal_data: { transaction_type: "inbound" } }],
    ["outro envio", { shipment: { id: 43 } }],
    ["outra empresa", { issuer: { user_id: 88 } }],
  ])("não oferece XML Full com %s", async (_, overrides) => {
    data["/shipments/88"] = { ...shipment, logistic_type: "fulfillment" }
    data["/users/33/invoices/shipments/88"] = { ...invoice, ...overrides }
    const result = await (await call()).json()
    expect(result.state).toBe("full")
    expect(result.ticket).toBeUndefined()
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it("não mascara rejeição da consulta por pedido com uma segunda busca por envio", async () => {
    const fetchData = mock.fetch.getMockImplementation()!
    data["/shipments/88"] = { ...shipment, logistic_type: "fulfillment" }
    mock.fetch.mockImplementation((url: string, init: RequestInit) =>
      url.endsWith(invOrder) ? Response.json({}, { status: 403 }) : fetchData(url, init),
    )
    expect((await call()).status).toBe(403)
    expect(mock.fetch.mock.calls.at(-1)?.[0]).toBe(apiRoot + invOrder)
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it("exige origem local, empresa ativa e confirmação explícita", async () => {
    expect((await call({}, "https://outro.test")).status).toBe(403)
    expect((await call({ organizationId: "outro" })).status).toBe(403)
    expect(
      (await call({ action: "issue", ticket: "1".repeat(13) + "." + "2".repeat(64) })).status,
    ).toBe(400)
    expect(mock.fetch).not.toHaveBeenCalled()
  })
  it.each(["", "*", "org:33:" + issuer + ":123", "outra:33:" + issuer + ":555"])(
    "mantém consulta sem habilitar emissão para %s",
    async (value) => {
      vi.stubEnv("ML_NFE_PILOT_ORDER", value)
      const result = await (await call()).json()
      expect(result.state).toBe("review")
      expect(result.ticket).toBeUndefined()
      expect((await issue("1".repeat(13) + "." + "2".repeat(64))).status).toBe(403)
      expect(mock.submit).not.toHaveBeenCalled()
    },
  )
  it("pode consultar como administrador mas não confirmar", async () => {
    const ticket = await prepare()
    mock.current.mockResolvedValue(company("admin"))
    expect((await (await call()).json()).ticket).toBeUndefined()
    expect((await issue(ticket)).status).toBe(403)
    expect(mock.claim).not.toHaveBeenCalled()
  })
  it("bloqueia consulta incompleta com 403 em vez de interpretar como ausência", async () => {
    mock.fetch
      .mockImplementationOnce(() => Response.json(data["/users/me"]))
      .mockImplementationOnce(() => Response.json(order))
      .mockImplementationOnce(() => Response.json(shipment))
      .mockImplementationOnce(() => Response.json({ error: "sigiloso" }, { status: 403 }))
    const res = await call()
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain("sigiloso")
    expect(mock.check).not.toHaveBeenCalled()
  })
  it.each([
    ["Full", "/shipments/88", { ...shipment, logistic_type: "fulfillment" }, "full"],
    [
      "cancelamento na venda",
      "/orders/555",
      { ...order, cancel_detail: { code: "cancel" } },
      "review",
    ],
    ["valor com frações", "/orders/555", { ...order, total_amount: 0.004 }, "review"],
    ["vendedor diferente", "/orders/555", { ...order, seller: { id: 99 } }, "review"],
    [
      "identificação divergente",
      "/users/me",
      { id: 33, site_id: "MLB", identification: { type: "CNPJ", number: "00000000000000" } },
      "review",
    ],
    [
      "logística divergente",
      "/shipments/88",
      { ...shipment, logistic: { type: "fulfillment" } },
      "review",
    ],
    ["anúncio não habilitado", "/can_invoice/items/MLB1234", { status: false }, "review"],
    [
      "outro pedido no envio",
      "/shipments/88/orders",
      [
        { order_id: 555, seller_id: 33 },
        { order_id: 556, seller_id: 33 },
      ],
      "review",
    ],
    ["nota no envio", "/shipments/88/invoice_data?siteId=MLB", { id: 5 }, "external"],
    ["registro pelo envio", "/users/33/invoices/shipments/88", { id: 5 }, "review"],
    ["cancelada", invOrder, { ...invoice, status: "cancelled" }, "review"],
    ["outra empresa", invOrder, { ...invoice, issuer: { user_id: 44 } }, "review"],
    ["autorizada", invOrder, invoice, "invoice"],
  ] as const)("interrompe antes de reservar se houver %s", async (_, path, row, state) => {
    data[path] = row
    const result = await (await call()).json()
    expect(result.state).toBe(state)
    expect(result.ticket).toBeUndefined()
    expect(mock.check).not.toHaveBeenCalled()
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it("confere carrinho e XML externo", async () => {
    data["/orders/555"] = { ...order, pack_id: 3 }
    const pack = { id: 3, shipment: { id: 88 }, orders: [{ id: 555 }] }
    data["/packs/3"] = { ...pack, orders: [{ id: 555 }, { id: 556 }] }
    expect((await (await call()).json()).state).toBe("review")
    data["/packs/3"] = pack
    data["/packs/3/fiscal_documents"] = { fiscal_documents: [{ id: 800 }] }
    expect((await (await call()).json()).state).toBe("external")
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it("exige o CNPJ confirmado pela empresa", async () => {
    mock.scope.mockResolvedValue({ sellerId: "33" })
    expect((await (await call()).json()).message).toContain("CNPJ")
    expect(mock.check).not.toHaveBeenCalled()
  })
  it.each(["history", "attempt", "confirmed"])(
    "interrompe se o histórico mudou para %s",
    async (blocked) => {
      const ticket = await prepare()
      mock.check.mockResolvedValue({ blocked, revision: 1 })
      expect((await (await issue(ticket)).json()).state).toBe("review")
      expect(mock.claim).not.toHaveBeenCalled()
    },
  )
  it("rejeita confirmação adulterada, expirada ou desatualizada", async () => {
    const ticket = await prepare()
    expect((await issue(ticket.slice(0, -1) + (ticket.endsWith("0") ? "1" : "0"))).status).toBe(409)
    data["/orders/555"] = { ...order, total_amount: 99 }
    expect((await issue(ticket)).status).toBe(409)
    data["/orders/555"] = order
    mock.check.mockResolvedValueOnce({ revision: 2, blocked: null })
    expect((await issue(ticket)).status).toBe(409)
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 301000)
    expect((await issue(ticket)).status).toBe(409)
    expect(mock.claim).not.toHaveBeenCalled()
  })
  it("sem confirmação da reserva nunca faz o POST", async () => {
    const ticket = await prepare()
    mock.claim.mockRejectedValue(new Error("concorrência"))
    expect((await issue(ticket)).status).toBe(409)
    expect(mock.submit).not.toHaveBeenCalled()
  })
  it.each(["timeout", "sem confirmação", "rejeição", "falha de gravação"])(
    "não reenvia se houver %s",
    async (reason) => {
      const ticket = await prepare()
      if (reason === "timeout") mock.submit.mockRejectedValue(new Error("timeout"))
      if (reason === "sem confirmação") mock.submit.mockResolvedValue(Response.json(invoice))
      if (reason === "rejeição") mock.submit.mockResolvedValue(Response.json({}, { status: 400 }))
      if (reason === "falha de gravação") mock.finish.mockRejectedValue(new Error("interrompido"))
      expect((await (await issue(ticket)).json()).state).toBe("uncertain")
      expect(mock.submit).toHaveBeenCalledTimes(1)
      expect(mock.finish).toHaveBeenCalledTimes(1)
    },
  )

  describe("consulta pelo número do pacote", () => {
    const pack = { id: 555, shipment: { id: 88 }, orders: [{ id: 777, seller_id: 33 }] }
    const packedOrder = { ...order, id: 777, pack_id: 555 }
    const packedInvoice = { ...invoice, order_id: 777, shipment: { id: 88 } }
    const resolvedPath = inv + "/777"
    const paths = () => mock.fetch.mock.calls.map(([url]) => url.slice(apiRoot.length))

    function usePack() {
      delete data["/orders/555"]
      data["/packs/555"] = pack
      data["/orders/777"] = packedOrder
      data["/shipments/88/orders"] = [{ order_id: 777, seller_id: 33, pack_id: 555 }]
    }

    afterEach(() => {
      expect(mock.claim).not.toHaveBeenCalled()
      expect(mock.submit).not.toHaveBeenCalled()
      for (const [, init] of mock.fetch.mock.calls) expect(init.method ?? "GET").toBe("GET")
    })

    it("após 404 resolve a venda única e mantém o número digitado na conferência da nota", async () => {
      usePack()
      data[resolvedPath] = packedInvoice
      const result = await (await call()).json()
      expect(result).toMatchObject({
        orderId: "555",
        resolvedOrderId: "777",
        packId: "555",
        state: "invoice",
      })
      expect(result.ticket).toBeUndefined()
      expect(paths().slice(0, 4)).toEqual(["/users/me", "/orders/555", "/packs/555", "/orders/777"])
      expect(paths()).toContain(resolvedPath)
      expect(paths()).not.toContain(invOrder)
    })

    it.each([
      ["self_service", "review"],
      ["fulfillment", "full"],
    ])("sem nota no pacote %s mantém a consulta sem emissão", async (logistic_type, state) => {
      usePack()
      data["/shipments/88"] = { ...shipment, logistic_type }
      const result = await (await call()).json()
      expect(result.state).toBe(state)
      expect(result.ticket).toBeUndefined()
      expect(paths()).toContain(resolvedPath)
      expect(mock.check).not.toHaveBeenCalled()
    })

    it("não usa uma confirmação anterior se o número agora identifica um pacote", async () => {
      const ticket = await prepare()
      usePack()
      expect((await issue(ticket)).status).toBe(404)
      expect(paths()).not.toContain("/packs/555")
    })

    it.each([
      ["outro pacote", "/packs/555", { ...pack, id: 556 }],
      ["pacote cancelado", "/packs/555", { ...pack, status: "cancelled" }],
      [
        "vários pedidos",
        "/packs/555",
        { ...pack, orders: [...pack.orders, { id: 778, seller_id: 33 }] },
      ],
      ["outro vendedor no pacote", "/packs/555", { ...pack, orders: [{ id: 777, seller_id: 34 }] }],
      ["outro pedido", "/orders/777", { ...packedOrder, id: 778 }],
      ["outro vendedor no pedido", "/orders/777", { ...packedOrder, seller: { id: 34 } }],
      ["outro vínculo", "/orders/777", { ...packedOrder, pack_id: 556 }],
      ["vínculo ausente", "/orders/777", { ...packedOrder, pack_id: null }],
      ["outro envio", "/orders/777", { ...packedOrder, shipping: { id: 89 } }],
      ["nota do número digitado", resolvedPath, { ...packedInvoice, order_id: 555 }],
      ["nota de outro envio", resolvedPath, { ...packedInvoice, shipment: { id: 89 } }],
    ] as const)("não libera a nota do pacote quando há %s", async (_, path, value) => {
      usePack()
      data[resolvedPath] = packedInvoice
      data[path] = value
      const result = await (await call()).json()
      expect(["invoice", "ready", "confirmed", "uncertain"]).not.toContain(result.state)
      expect(result.ticket).toBeUndefined()
      if (path !== resolvedPath) expect(paths()).not.toContain(resolvedPath)
    })

    it.each([
      [401, 409],
      [403, 403],
      [429, 429],
      [500, 502],
    ])("não procura o pacote se a venda responde HTTP %i", async (status, expected) => {
      mock.fetch
        .mockResolvedValueOnce(Response.json(data["/users/me"]))
        .mockResolvedValueOnce(new Response(null, { status }))
      expect((await call()).status).toBe(expected)
      expect(paths()).toEqual(["/users/me", "/orders/555"])
    })
  })
})
