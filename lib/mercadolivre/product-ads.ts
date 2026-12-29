import { z } from "zod"
import { monthRange } from "./workspace-sales-summary"

export class AdsError extends Error {
  constructor(
    message = "O Mercado Ads retornou dados incompletos ou divergentes. Consulte novamente.",
    readonly status = 502,
  ) {
    super(message)
  }
}

export function adsPeriod(month: string) {
  const range = monthRange(month)
  if (!range) throw new AdsError("Período inválido.", 400)
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  )
  const from = month + "-01"
  if (from > today) throw new AdsError("Selecione um mês atual ou anterior.", 400)
  // Never truncate the start of a month to the Product Ads retention window.
  if (Date.parse(today) - Date.parse(from) > 90 * 86400000)
    throw new AdsError(
      "O início do mês está fora dos últimos 90 dias disponíveis no Mercado Ads.",
      422,
    )
  return { from, to: today.startsWith(month) ? today : month + "-" + range.days }
}

const id = z
  .union([z.number().int().safe().positive(), z.string().regex(/^[1-9]\d{0,19}$/)])
  .transform(String)
const account = z.object({ id, site_id: z.literal("MLB").optional() })
const count = z.number().int().safe().nonnegative()
const advertisers = z.object({
  paging: z.object({ offset: z.literal(0), total: count }).optional(),
  advertisers: z.array(
    z.object({ advertiser_id: id, site_id: z.string().min(1), user_id: id.optional() }),
  ),
})
const money = z
  .number()
  .finite()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER / 100)
const metrics = z.object({
  cost: money,
  clicks: count.nullish(),
  total_amount: money.nullish(),
  advertising_items_quantity: count.nullish(),
})
const page = z.object({
  paging: z.object({ offset: count, total: count, limit: count.min(1).max(50) }),
  results: z
    .array(
      z.object({
        id,
        advertiser_id: id.optional(),
        site_id: z.literal("MLB").optional(),
        currency_id: z.literal("BRL").optional(),
        metrics: z.unknown().optional(),
      }),
    )
    .max(50),
  metrics_summary: z.unknown().optional(),
})

function totals(rows: z.infer<typeof metrics>[]) {
  function sum(field: keyof z.infer<typeof metrics>) {
    let total = 0
    for (const row of rows) {
      const value = row[field]
      if (value == null) return null
      total += value
    }
    const currency = field === "cost" || field === "total_amount"
    const units = currency ? Math.round(total * 100) : total
    if (!Number.isSafeInteger(units)) throw new AdsError()
    return currency ? units / 100 : units
  }
  const cost = sum("cost")
  if (cost == null) throw new AdsError()
  return {
    cost,
    clicks: sum("clicks"),
    revenue: sum("total_amount"),
    sales: sum("advertising_items_quantity"),
  }
}

export async function readProductAds(
  { accessToken, mlUserId }: { accessToken: string; mlUserId: string },
  { from, to }: ReturnType<typeof adsPeriod>,
  signal: AbortSignal,
) {
  async function read(path: string, version?: "1" | "2"): Promise<unknown> {
    const response = await fetch("https://api.mercadolibre.com" + path, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + accessToken,
        Accept: "application/json",
        ...(version && { "Api-Version": version }),
      },
      signal,
      redirect: "error",
      cache: "no-store",
    })
    if (response.status === 401)
      throw new AdsError("Reconecte a conta do Mercado Livre nas configurações.", 409)
    if (response.status === 403 || (version === "1" && response.status === 404))
      throw new AdsError(
        "Sem acesso ao Product Ads. Confira as permissões em Publicidade no Mercado Livre.",
        403,
      )
    if (response.status === 429)
      throw new AdsError(
        "O Mercado Ads limitou as consultas. Tente novamente em alguns minutos.",
        429,
      )
    if (response.status !== 200)
      throw new AdsError("Não foi possível consultar o Mercado Ads. Tente novamente.")
    return response.json()
  }

  const me = account.safeParse(await read("/users/me"))
  if (!me.success || me.data.id !== mlUserId)
    throw new AdsError("A conta do Mercado Livre não confere com a empresa selecionada.", 409)
  const list = advertisers.safeParse(await read("/advertising/advertisers?product_id=PADS", "1"))
  if (
    !list.success ||
    (list.data.paging && list.data.paging.total !== list.data.advertisers.length)
  )
    throw new AdsError()
  const brazil = list.data.advertisers.filter((a) => a.site_id === "MLB")
  if (!brazil.length)
    throw new AdsError(
      "Nenhum anunciante brasileiro de Product Ads disponível para esta conta.",
      422,
    )
  if (brazil.length !== 1 || (brazil[0].user_id && brazil[0].user_id !== mlUserId))
    throw new AdsError(
      "Não foi possível identificar um único anunciante brasileiro desta conta.",
      409,
    )
  const advertiser = brazil[0].advertiser_id
  const seen = new Set<string>()
  const rows: z.infer<typeof metrics>[] = []
  let expected: number | undefined
  while (rows.length + 50 <= 10000) {
    const params = new URLSearchParams({
      date_from: from,
      date_to: to,
      limit: "50",
      offset: String(rows.length),
      metrics: "cost,clicks,total_amount,advertising_items_quantity",
      metrics_summary: "true",
    })
    const result = page.safeParse(
      await read(
        `/advertising/MLB/advertisers/${advertiser}/product_ads/campaigns/search?${params}`,
        "2",
      ),
    )
    if (!result.success) throw new AdsError()
    const { paging, results, metrics_summary } = result.data
    if (
      paging.offset !== rows.length ||
      (expected !== undefined && paging.total !== expected) ||
      results.length !== Math.min(paging.limit, paging.total - paging.offset)
    )
      throw new AdsError()
    expected = paging.total
    for (const campaign of results) {
      if (
        seen.has(campaign.id) ||
        (campaign.advertiser_id && campaign.advertiser_id !== advertiser)
      )
        throw new AdsError()
      seen.add(campaign.id)
    }
    // The global summary is across campaigns. Never add it to per-campaign values.
    if (!rows.length) {
      const summary = metrics.safeParse(metrics_summary)
      if (summary.success) {
        const reported = totals([summary.data])
        const known = results.flatMap((r) => {
          const row = metrics.safeParse(r.metrics)
          return row.success ? [row.data] : []
        })
        const observed = totals(known)
        // Reject a summary that contradicts the costs visible on this page.
        if (
          reported.cost < observed.cost ||
          (known.length === expected && reported.cost !== observed.cost)
        )
          throw new AdsError()
        return reported
      }
    }
    if (!results.length)
      throw new AdsError("O Mercado Ads não confirmou gastos nesse período.", 422)
    for (const campaign of results) {
      const values = metrics.safeParse(campaign.metrics)
      if (!values.success) throw new AdsError()
      rows.push(values.data)
    }
    if (rows.length === expected) return totals(rows)
  }
  throw new AdsError("O Mercado Ads não disponibilizou todas as campanhas deste período.", 422)
}
