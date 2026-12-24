"use client"

import { useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"

type Listing = {
  id: string
  catalog_product_id: string
  catalog_listing?: boolean
  hasVariations?: boolean
  currency_id?: string
  price?: number
  listing_type_id?: string
  sold_quantity?: number | null
  available_quantity?: number | null
  verification?:
    | (Pick<Offer, "price"> & {
        logistics: string | null
        stock: string | null
        sold: number | null
        plan: string | null
      })
    | null
  shipping?: { logistic_type?: string }
}
type Listings = {
  paging: { total: number; offset: number; limit: number }
  listings: Listing[]
  complete: boolean
}
type Offer = {
  itemId: string
  price: number
  plan?: string
  logistics?: string
  stock?: string
  reputation?: string
  sold?: number
  winner: boolean
}
type Catalog = {
  productId: string
  offers: Offer[]
  partial: boolean
  nextOffset?: number
  restricted?: boolean
  validationStopped?: boolean
  validationIssues?: { source: string; status: number; policy?: true }[]
}
const stages: Record<string, string> = {
  product: "ficha do produto",
  offers: "lista de ofertas",
  "first-page": "lista de ofertas",
  bulk: "detalhes dos anúncios",
  competition: "concorrência",
  profiles: "perfis",
}
function accessWarning(result: Catalog) {
  const descriptions = (result.validationIssues ?? []).map(
    ({ source, status, policy }) =>
      (stages[source] || "consulta") +
      " (HTTP " +
      status +
      (policy ? ", política de acesso" : "") +
      ")",
  )
  const steps = Array.from(new Set(descriptions)).join(", ")
  return (
    "O Mercado Livre restringiu a consulta" +
    (steps ? " em " + steps : "") +
    ". Teste interrompido com resultados parciais."
  )
}
const limit = 50
const code = /^MLB\d{1,18}$/
const empty = {
  sample: 0,
  active: 0,
  repeatedProducts: 0,
  sourceLimited: false,
  checked: 0,
  partial: 0,
  winners: 0,
  returned: 0,
  duplicateOffers: 0,
  logistics: 0,
  stock: 0,
  rating: 0,
  plan: 0,
  sold: 0,
  own: 0,
  comparable: 0,
  consistent: 0,
  example: "",
  normalized: null as Record<
    string,
    { matched: number; compared: number; provided: number }
  > | null,
}
type Summary = typeof empty

async function read<T>(path: string, signal: AbortSignal, org?: string) {
  const response = await fetch(path, {
    mode: "same-origin",
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
  })
  if (response.redirected || response.status === 401 || response.status === 403)
    throw new Error("Validação interrompida. Confira o acesso à empresa.")
  if (response.status === 429)
    throw new Error("Limite de consultas atingido. Validação interrompida.")
  if (!response.ok) throw new Error("Consulta interrompida. Confira a conexão com o Mercado Livre.")
  const result = await response.json()
  if (!result.ok || !result.data?.organizationId || (org && result.data.organizationId !== org))
    throw new Error("Não foi possível confirmar a empresa.")
  return result.data as T
}

// Round-robin across logistics, price bands and listing formats within a status.
function samplePage(listings: Listing[]) {
  const groups = new Map<string, Listing[]>()
  for (const row of listings) {
    const key = [
      row.shipping?.logistic_type,
      row.listing_type_id,
      Math.floor(Math.log10(Math.max(1, row.price || 1))),
    ].join("|")
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const sorted: Listing[] = []
  while (groups.size) {
    for (const [key, group] of groups) {
      sorted.push(group.splice(Math.floor(Math.random() * group.length), 1)[0])
      if (!group.length) groups.delete(key)
    }
  }
  return sorted.sort(
    (a, b) => Number(b.catalog_listing === true) - Number(a.catalog_listing === true),
  )
}

async function selectProducts(
  org: string,
  signal: AbortSignal,
  summary: Summary,
  ownOnly: boolean,
) {
  const products = new Map<string, Listing>()
  for (const status of ["active", "paused", "closed"]) {
    let offset = 0
    const eligible: Listing[] = []
    // No catalog filter here. The ordinary listing endpoint skips price-to-win requests.
    const pageLimit = ownOnly ? 6 : 3
    for (let page = 0; page < pageLimit; page++) {
      const params = new URLSearchParams({ organizationId: org, status, offset: String(offset) })
      if (ownOnly) params.set("verifyCatalog", "true")
      const result = await read<Listings>("/api/ml/workspace-listings?" + params, signal, org)
      if (result.paging.offset !== offset || !result.complete) {
        throw new Error("A listagem da empresa chegou incompleta. Validação interrompida.")
      }
      for (const row of result.listings) {
        if (
          !code.test(row.id) ||
          !code.test(row.catalog_product_id) ||
          row.id === row.catalog_product_id ||
          row.hasVariations
        )
          continue
        eligible.push(row)
      }
      offset += result.paging.limit
      if (offset >= result.paging.total || !result.listings.length) break
      if (page === pageLimit - 1) summary.sourceLimited = true
      if (
        ownOnly &&
        new Set([...products.keys(), ...eligible.map((row) => row.catalog_product_id)]).size >=
          limit
      )
        break
    }
    for (const row of samplePage(eligible)) {
      if (products.has(row.catalog_product_id)) {
        summary.repeatedProducts++
        continue
      }
      products.set(row.catalog_product_id, row)
      if (status === "active") summary.active++
      if (products.size === limit) break
    }
    if (products.size === limit) break
  }
  summary.sample = products.size
  return [...products.values()]
}

function record(summary: Summary, listing: Listing, result: Catalog) {
  if (result.productId !== listing.catalog_product_id || !Array.isArray(result.offers))
    throw new Error("O produto mudou. Validação interrompida.")
  summary.checked++
  if (result.partial || result.nextOffset != null || result.restricted || result.validationStopped)
    summary.partial++
  const unique = new Map(result.offers.map((o) => [o.itemId, o]))
  summary.duplicateOffers += result.offers.length - unique.size
  if ([...unique.values()].some((row) => row.winner)) summary.winners++
  for (const offer of unique.values()) {
    summary.returned++
    if (offer.logistics) summary.logistics++
    if (offer.stock != null) summary.stock++
    if (offer.reputation) summary.rating++
    if (offer.plan) summary.plan++
    if (Number.isSafeInteger(offer.sold)) summary.sold++
  }
  const own = unique.get(listing.id)
  if ((own && !summary.own) || !summary.example) {
    summary.example =
      "/calculadora/concorrentes?" +
      new URLSearchParams({ produto: result.productId, ofertas: listing.id })
  }
  if (!own) return
  summary.own++
  const checks: boolean[] = []
  if (listing.currency_id === "BRL" && typeof listing.price === "number")
    checks.push(listing.price === own.price)
  if (listing.listing_type_id && own.plan) checks.push(listing.listing_type_id === own.plan)
  if (listing.shipping?.logistic_type && own.logistics)
    checks.push(listing.shipping.logistic_type === own.logistics)
  if (typeof listing.sold_quantity === "number" && typeof own.sold === "number")
    checks.push(listing.sold_quantity === own.sold)
  if (checks.length) {
    summary.comparable++
    if (checks.every(Boolean)) summary.consistent++
  }
}

function checkOwnData(products: Listing[], summary: Summary) {
  const fields: NonNullable<Summary["normalized"]> = {}
  for (const row of products) {
    const data = row.verification
    const pairs: [string, unknown, unknown][] = [
      ["Preço", row.currency_id === "BRL" ? row.price : null, data?.price],
      ["Logística", row.shipping?.logistic_type, data?.logistics],
      [
        "Estoque",
        row.available_quantity != null ? String(row.available_quantity) : null,
        data?.stock,
      ],
      ["Tipo de anúncio", row.listing_type_id, data?.plan],
      ["Unidades vendidas", row.sold_quantity, data?.sold],
    ]
    let complete = true
    for (const [label, original, value] of pairs) {
      const counts = (fields[label] ??= { provided: 0, compared: 0, matched: 0 })
      if (value != null) counts.provided++
      if (value != null && original != null) {
        counts.compared++
        if (value === original) counts.matched++
      }
      if (value == null || original == null || value !== original) complete = false
    }
    if (complete) summary.consistent++
    if (data) summary.checked++
  }
  summary.normalized = fields
}

async function validate(signal: AbortSignal, publish: (s: Summary) => void, ownOnly: boolean) {
  const { organizationId } = await read<{ organizationId: string }>(
    "/api/workspace/context",
    signal,
  )
  const summary = { ...empty }
  const sample = await selectProducts(organizationId, signal, summary, ownOnly)
  if (ownOnly) {
    signal.throwIfAborted()
    checkOwnData(sample, summary)
    publish({ ...summary })
    return sample.length
      ? "Conferência dos dados próprios concluída."
      : "Nenhum produto com catálogo e sem variações na amostra."
  }
  publish({ ...summary })
  // Check access with one product before allowing a pair of requests in flight.
  for (let i = 0; i < sample.length; ) {
    const batch = sample.slice(i, i + (i === 0 ? 1 : 2))
    await Promise.all(
      batch.map(async (listing) => {
        const params = new URLSearchParams({
          organizationId,
          product_id: listing.catalog_product_id,
          item_id: listing.id,
        })
        const result = await read<Catalog>(
          "/api/ml/catalog-offers?" + params,
          signal,
          organizationId,
        )
        signal.throwIfAborted()
        record(summary, listing, result)
        publish({ ...summary })
        if (result.restricted || result.validationStopped) throw new Error(accessWarning(result))
      }),
    )
    i += batch.length
  }
  return sample.length
    ? "Validação concluída."
    : "Nenhum produto com catálogo e sem variações na amostra."
}

type FlexValidation = {
  checks: { announced: boolean; hasFlex: boolean | null; status: number | null }[]
  stopped: number | null
}

async function validateFlex(signal: AbortSignal) {
  const { organizationId } = await read<{ organizationId: string }>(
    "/api/workspace/context",
    signal,
  )
  const params = new URLSearchParams({ organizationId, verifyCatalog: "true", verifyFlex: "true" })
  const { flexValidation } = await read<{ flexValidation: FlexValidation }>(
    "/api/ml/workspace-listings?" + params,
    signal,
    organizationId,
  )
  signal.throwIfAborted()
  const { checks, stopped } = flexValidation
  if (!checks.length && !stopped)
    return "Sem indicação explícita de Flex nos primeiros 20 anúncios ativos."
  const lines = checks.map(({ announced, hasFlex, status }) => {
    const source = announced ? "Anúncio com Flex" : "Anúncio sem Flex"
    if (hasFlex === null)
      return source + " · Flex inconclusivo" + (status ? " (HTTP " + status + ")." : ".")
    return (
      source +
      (hasFlex ? " · API indica Flex ativo" : " · API indica Flex inativo") +
      (announced === hasFlex ? " · Confere." : " · Divergência.")
    )
  })
  if (stopped)
    lines.push(
      stopped === 429
        ? "Limite de consultas atingido. Teste interrompido."
        : stopped === 401 || stopped === 403
          ? "Acesso recusado pelo Mercado Livre (HTTP " + stopped + "). Teste interrompido."
          : "Resposta inválida ou indisponível. Teste interrompido.",
    )
  return lines.join("\n")
}

export function CatalogValidation() {
  const params = useSearchParams()
  return params.get("validacao") === "1" ? <Pilot /> : null
}

function count(n: number, single: string, plural: string) {
  return n + " " + (n === 1 ? single : plural)
}

function Pilot() {
  const current = useRef<AbortController | null>(null)
  type Mode = "catalog" | "own" | "flex"
  const [running, setRunning] = useState<Mode | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [message, setMessage] = useState("")
  useEffect(
    () => () => {
      current.current?.abort()
      current.current = null
    },
    [],
  )
  async function run(mode: Mode) {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setRunning(mode)
    setSummary(null)
    setMessage("Selecionando produtos da empresa…")
    try {
      if (mode === "flex") {
        const message = await validateFlex(controller.signal)
        if (current.current === controller) setMessage(message)
        return
      }
      const ownOnly = mode === "own"
      const result = await validate(
        controller.signal,
        (s) => {
          if (!controller.signal.aborted) {
            setSummary(s)
            if (!ownOnly) setMessage("Conferindo catálogos…")
          }
        },
        ownOnly,
      )
      if (current.current === controller) setMessage(result)
    } catch (error) {
      if (current.current === controller) {
        setMessage(
          controller.signal.aborted
            ? "Teste cancelado."
            : error instanceof Error && error.name === "Error"
              ? error.message
              : "Consulta interrompida. Os dados podem estar incompletos.",
        )
        controller.abort()
      }
    } finally {
      if (current.current === controller) {
        current.current = null
        setRunning(null)
      }
    }
  }
  const s = summary
  return (
    <section className="mt-5 border-t border-[#dce5e1] pt-4 text-sm">
      <h2 className="font-semibold">Validação de catálogo</h2>
      <p className="mt-1 text-xs text-[#526963]">
        Até 50 produtos distintos sem variações. Primeiro os ativos, depois os pausados e
        encerrados. Consulta somente de leitura.
      </p>
      <button
        type="button"
        disabled={!!running && running !== "catalog"}
        onClick={() => (running ? current.current?.abort() : void run("catalog"))}
        className="mt-3 w-full cursor-pointer rounded-lg bg-[#10694f] px-4 py-2 font-medium text-white disabled:opacity-40"
      >
        {running === "catalog" ? "Cancelar teste" : "Validar meus anúncios"}
      </button>
      <button
        type="button"
        disabled={!!running && running !== "own"}
        onClick={() => (running ? current.current?.abort() : void run("own"))}
        className="mt-2 w-full cursor-pointer rounded-lg border border-[#10694f] px-4 py-2 font-medium text-[#10694f] disabled:opacity-40"
      >
        {running === "own" ? "Cancelar conferência" : "Conferir apenas dados próprios"}
      </button>
      <button
        type="button"
        disabled={!!running && running !== "flex"}
        onClick={() => (running ? current.current?.abort() : void run("flex"))}
        className="mt-2 w-full cursor-pointer rounded-lg border border-[#10694f] px-4 py-2 font-medium text-[#10694f] disabled:opacity-40"
      >
        {running === "flex" ? "Cancelar validação do Flex" : "Validar Flex nos meus anúncios"}
      </button>
      <p className="mt-1 text-xs text-[#526963]">
        Flex · Só o titular pode comparar até dois anúncios próprios da primeira página com a API.
      </p>
      <p role="status" className="mt-2 whitespace-pre-line text-xs">
        {message}
      </p>
      {s && s.sample > 0 ? (
        <div className="mt-3 space-y-2 text-xs">
          <p className="font-semibold">
            {s.normalized ? "Produtos com leitura normalizada" : "Catálogos consultados"} ·{" "}
            {s.checked} de {s.sample}
          </p>
          <p>
            {count(s.active, "ativo", "ativos")} ·{" "}
            {count(
              s.repeatedProducts,
              "produto repetido descartado",
              "produtos repetidos descartados",
            )}
            {s.sourceLimited ? " · Amostra limitada por paginação" : ""}
          </p>
          {s.normalized ? (
            <div className="space-y-2">
              <p>
                Conferência interna da conversão dos campos da mesma listagem. Sem comparação
                externa ou consulta a concorrentes.
              </p>
              <table className="w-full text-right tabular-nums">
                <thead>
                  <tr>
                    <th className="text-left">Campo</th>
                    <th>Com dado</th>
                    <th>Conferem¹</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(s.normalized).map(([key, counts]) => (
                    <tr key={key}>
                      <td className="py-0.5 text-left">{key}</td>
                      <td>
                        {counts.provided} de {s.sample}
                      </td>
                      <td>{counts.compared ? counts.matched + " de " + counts.compared : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>¹ Campos coincidentes entre os comparáveis.</p>
              <p className="font-semibold">
                Produtos com os cinco campos coincidentes · {s.consistent} de {s.sample}
              </p>
            </div>
          ) : (
            <>
              <p>
                {count(s.partial, "consulta parcial", "consultas parciais")} ·{" "}
                {count(
                  s.winners,
                  "catálogo com vencedor identificado",
                  "catálogos com vencedor identificado",
                )}
              </p>
              <p className="pt-1 font-semibold">Cobertura nas ofertas da primeira página</p>
              <dl className="space-y-1 tabular-nums">
                {Object.entries({
                  Logística: s.logistics,
                  Estoque: s.stock,
                  Reputação: s.rating,
                  "Tipo de anúncio": s.plan,
                  "Unidades vendidas": s.sold,
                }).map(([label, num]) => (
                  <div className="flex justify-between" key={label}>
                    <dt>{label}</dt>
                    <dd>
                      {num} de {s.returned}
                    </dd>
                  </div>
                ))}
              </dl>
              <p>
                {count(s.duplicateOffers, "oferta repetida", "ofertas repetidas")} ·{" "}
                {count(s.own, "anúncio próprio encontrado", "anúncios próprios encontrados")}
              </p>
              <p>
                {s.comparable
                  ? s.consistent +
                    " de " +
                    count(
                      s.comparable,
                      "anúncio próprio confere nos campos comparáveis.",
                      "anúncios próprios coincidem nos campos comparáveis.",
                    )
                  : "Sem anúncios próprios comparáveis."}
              </p>
              {s.example ? (
                <a className="inline-block font-medium text-[#10694f] underline" href={s.example}>
                  Abrir produto da amostra
                </a>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  )
}
