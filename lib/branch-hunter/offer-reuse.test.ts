import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { afterEach, expect, it, vi } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/offer-reuse.js", "utf8")
const context = {
  product: "MLB101",
  organizationId: "org-a",
  link: "https://www.mercadolivre.com.br/p/MLB101?attributes=COLOR:Azul",
  variant: "COLOR:Azul",
  destination: "Destino A",
}
const row = {
  itemId: "MLB701",
  sellerId: "123",
  price: 111.99,
  store: "https://www.mercadolivre.com.br/loja/filial",
  officialStoreId: "11",
}
const service = { sellerId: "123", logistics: "xd_drop_off", flexActive: true, me2: true }
function setup() {
  vi.useFakeTimers()
  return runInNewContext(source + "\n;BranchOfferReuse.create()", {
    Date,
    setTimeout,
    clearTimeout,
  })
}
afterEach(() => vi.useRealTimers())

it("retém somente as modalidades e o vendedor por 15 minutos sem renovar o prazo ao ler", () => {
  const reuse = setup()
  const data = {
    ...service,
    nickname: "privado",
    html: "privado",
    stock: 92,
    location: "privado",
    delivery: "hoje",
    sellerName: "privado",
  }
  expect(reuse.set(context, row, data)).toBe(true)
  data.flexActive = false
  const first = reuse.get(context, row)
  expect(first).toEqual(service)
  first.logistics = "cross_docking"
  vi.advanceTimersByTime(899_999)
  expect(reuse.get({ ...context }, { ...row })).toEqual(service)
  vi.advanceTimersByTime(1)
  expect(vi.getTimerCount()).toBe(0)
  expect(reuse.get(context, row)).toBeNull()
})

it("não restaura fichas expiradas se o navegador suspender os temporizadores", () => {
  const reuse = setup()
  reuse.set(context, row, service)
  vi.setSystemTime(Date.now() + 900_001)
  expect(reuse.get(context, row)).toBeNull()
  reuse.set(context, row, service)
  vi.setSystemTime(Date.now() - 500)
  expect(reuse.get(context, row)).toBeNull()
})

it("mantém o prazo independente por anúncio e remove a entrada mais antiga acima de 50", () => {
  const reuse = setup()
  const item = (i: number) => ({ ...row, itemId: "MLB" + (1000 + i) })
  for (let i = 0; i < 51; i++) reuse.set(context, item(i), service)
  expect(reuse.get(context, item(0))).toBeNull()
  expect(vi.getTimerCount()).toBe(50)
  for (let i = 1; i < 51; i++) expect(reuse.get(context, item(i))).toEqual(service)
  vi.advanceTimersByTime(25000)
  reuse.set(context, item(25), service)
  vi.advanceTimersByTime(875_000)
  expect(reuse.get(context, item(25))).toEqual(service)
  expect(vi.getTimerCount()).toBe(1)
  reuse.clear()
  expect(vi.getTimerCount()).toBe(0)
  expect(reuse.get(context, item(25))).toBeNull()
})

it("não reaproveita entradas entre abas", () => {
  const a = setup(),
    b = setup()
  a.set(context, row, service)
  expect(b.get(context, row)).toBeNull()
  expect(a.get(context, row)).toEqual(service)
  a.clear()
  b.clear()
})
it.each([
  { organizationId: "org-b" },
  { organizationId: "" },
  { destination: "Destino B" },
  { destination: "" },
  { destination: null },
  { variant: "COLOR:Verde" },
  { variant: undefined },
  { link: context.link + "&foo=1" },
  { product: "MLB102" },
])("mudança de contexto remove inclusive a ficha anterior %#", (update) => {
  const reuse = setup()
  reuse.set(context, row, service)
  expect(reuse.get({ ...context, ...update }, row)).toBeNull()
  expect(reuse.get(context, row)).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})
it("compara o rótulo inteiro e aceita uma variante vazia explícita", () => {
  const reuse = setup()
  const a = { ...context, variant: "", destination: "x".repeat(500) + "A" }
  expect(reuse.set(a, row, service)).toBe(true)
  expect(reuse.get(a, row)).toEqual(service)
  expect(reuse.get({ ...a, destination: "x".repeat(500) + "B" }, row)).toBeNull()
})
it.each([
  { price: 110.99 },
  { price: 0 },
  { price: NaN },
  { price: Infinity },
  { sellerId: "125" },
  { sellerId: "" },
  { officialStoreId: "22" },
  { officialStoreId: null },
  { variationId: "42" },
  { variation_id: "42" },
  { store: row.store + "-2" },
  { ignoreShipping: true },
  { ignoreMain: true },
  { deliveryBlocked: true },
  { canBuy: false },
  { unclearMode: true },
  { flexConflict: true },
  { logisticsConflict: true },
  { logistics: "cross_docking" },
  { flexActive: false },
])("não associa identidade alterada ou informação divergente %#", (update) => {
  const reuse = setup()
  reuse.set(context, row, service)
  expect(reuse.get(context, { ...row, ...update })).toBeNull()
  expect(reuse.get(context, row)).toBeNull()
})

it("confere loja, anúncio e preço mesmo quando a lista omite o vendedor", () => {
  const reuse = setup()
  const anonymous = { ...row, sellerId: null }
  expect(reuse.set(context, anonymous, service)).toBe(true)
  expect(reuse.get(context, anonymous)).toEqual(service)
  expect(reuse.get(context, { ...anonymous, itemId: "MLB702" })).toBeNull()
  expect(reuse.get(context, row)).toEqual(service)
  expect(reuse.get(context, { ...anonymous, sellerId: "333" })).toBeNull()
  expect(reuse.set(context, anonymous, { logistics: "cross_docking" })).toBe(true)
  expect(reuse.get(context, anonymous)).toEqual({
    logistics: "cross_docking",
    flexActive: null,
    me2: false,
  })
  expect(reuse.get(context, row)).toBeNull()
})
it.each([
  null,
  {},
  { delivery: "Chega hoje" },
  { me2: true },
  { flexActive: false },
  { logistics: "me2" },
  { logistics: "no_flex" },
  { logistics: "unknown" },
  { logistics: "me1", flexActive: true },
  { logistics: "turbo", flexActive: false },
  { logistics: "cross_docking", flexActive: false },
  { logistics: "xd_drop_off", flexActive: false },
  { ...service, flexConflict: true },
  { ...service, unclearMode: true },
  { ...service, sellerId: "999" },
  { ...service, itemId: "MLB333" },
])("sem sinal positivo inequívoco, apaga o registro em vez de mantê-lo %#", (data) => {
  const reuse = setup()
  reuse.set(context, row, service)
  expect(reuse.set(context, row, data)).toBe(false)
  expect(reuse.get(context, row)).toBeNull()
})
it("trata base e Flex como informações independentes", () => {
  const reuse = setup()
  expect(reuse.set(context, row, { logistics: "cross_docking" })).toBe(true)
  expect(reuse.get(context, row)).toEqual({
    sellerId: "123",
    logistics: "cross_docking",
    flexActive: null,
    me2: false,
  })
  expect(reuse.set(context, row, { flexActive: true })).toBe(true)
  expect(reuse.get(context, row)).toEqual({
    sellerId: "123",
    logistics: null,
    flexActive: true,
    me2: false,
  })
  expect(reuse.get(context, { ...row, logistics: "me1" })).toBeNull()
})
