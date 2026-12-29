"use node"

import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, type ActionCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { decryptToken, encryptToken, isEncrypted } from "../lib/crypto/token-cipher"
import { withRefreshLease } from "../lib/mercadolivre/refresh-lease"
import { earlier, localDay } from "../lib/mercadolivre/full-planning"
import {
  identifier,
  lines,
  object,
  operationPayload,
  shipmentOrders,
  units,
  type OrderLine,
} from "../lib/mercadolivre/full-api"

import {
  apiRoot,
  fullBatchReader,
  type Load,
  SyncIssue,
  checkResponse,
  loader,
  scan,
  readOrder,
} from "../lib/mercadolivre/full-reader"
type Lease = { id: Id<"fullConfig">; lease: number }

// Only controlled text and numeric HTTP statuses can reach the admin panel.
// Never persist provider error bodies, tokens, URLs, order IDs or raw exceptions.
function diagnostic(stage: string, cause: unknown) {
  const reason =
    cause instanceof SyncIssue
      ? cause.message
      : cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")
        ? "O tempo de resposta do Mercado Livre acabou. Tente novamente."
        : "Não foi possível concluir esta etapa. Confira a conexão e tente novamente."
  return stage + " · " + reason
}
function requireKey() {
  if (!process.env.TOKEN_ENCRYPTION_KEY)
    throw new SyncIssue(
      "Falta TOKEN_ENCRYPTION_KEY no Convex. Confira a configuração com a Vercel.",
    )
}
function secret(value: string) {
  if (!value) throw new SyncIssue("Credencial ausente. Reconecte o Mercado Livre.")
  if (!isEncrypted(value)) return value
  requireKey()
  try {
    return decryptToken(value)
  } catch {
    throw new SyncIssue(
      "Falha ao abrir a credencial. Confira se TOKEN_ENCRYPTION_KEY coincide na Vercel e no Convex.",
    )
  }
}
export async function accessToken(
  ctx: ActionCtx,
  lease: Lease | { jobId: Id<"fiscalSyncJobs">; lease: number },
  account: Doc<"mercadoLivreAccounts">,
): Promise<string> {
  if (account.expiresAt > Date.now() + 300000) return secret(account.accessToken)
  const client_id = process.env.MERCADO_LIVRE_CLIENT_ID,
    client_secret = process.env.MERCADO_LIVRE_CLIENT_SECRET
  requireKey()
  if (!client_id || !client_secret)
    throw new SyncIssue(
      "Falta configurar o ID ou o segredo do aplicativo do Mercado Livre no Convex.",
    )
  return withRefreshLease(
    account,
    (guard) =>
      "jobId" in lease
        ? ctx.runMutation(internal.fiscalSync.beginRefresh, { ...lease, ...guard })
        : ctx.runMutation(internal.fullChanges.beginRefresh, { ...lease, ...guard }),
    (newer) => secret(newer.accessToken),
    async (guard) => {
      const response = await fetch(apiRoot + "/oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id,
          client_secret,
          grant_type: "refresh_token",
          refresh_token: secret(account.refreshToken),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 400 || response.status === 401)
        throw new SyncIssue(
          "HTTP " +
            response.status +
            " · Renovação recusada. Confira o aplicativo e reconecte o Mercado Livre.",
        )
      checkResponse(response)
      const data = object(await response.json())
      if (
        identifier(data.user_id) !== account.mlUserId ||
        !units(data.expires_in) ||
        typeof data.access_token !== "string" ||
        !data.access_token ||
        typeof data.refresh_token !== "string" ||
        !data.refresh_token
      )
        throw new SyncIssue("O Mercado Livre não confirmou a conta e as novas credenciais.")
      const accepted = await ctx.runMutation(internal.fullChanges.refresh, {
        ...guard,
        organizationId: account.organizationId,
        credentials: {
          expiresIn: Number(data.expires_in),
          accessToken: encryptToken(data.access_token),
          refreshToken: encryptToken(data.refresh_token),
        },
      })
      if (!accepted)
        throw new SyncIssue("A conexão mudou durante a renovação. Aguarde outra sincronização.")
      return data.access_token
    },
    (guard) =>
      ctx.runMutation(internal.fullChanges.refresh, {
        ...guard,
        organizationId: account.organizationId,
      }),
  )
}
async function validateLink(ctx: ActionCtx, lease: Lease, link: Doc<"fullLinks">, load: Load) {
  const item = await load("/items/" + link.itemId)
  const variants = Array.isArray(item.variations) ? item.variations.map(object) : []
  const selected = link.variationId
    ? variants.find((v) => identifier(v.id) === link.variationId)
    : variants.length
      ? null
      : item
  const ref = { ...lease, linkId: link._id }
  if (!selected || identifier(item.seller_id) !== link.sellerId || item.id !== link.itemId) {
    await ctx.runMutation(internal.fullChanges.verifyLink, {
      ...ref,
      issue: "Confira a conta, o anúncio e a variação.",
    })
    return { error: "Há vínculos pendentes. Confira a conta e as variações." }
  }
  const inventoryId = identifier(selected.inventory_id) || undefined
  const userProductId = identifier(selected.user_product_id) || undefined
  if (selected.inventory_id != null && !inventoryId)
    throw new SyncIssue("O inventário informado não pôde ser confirmado.")
  let error: string | undefined, warning: string | undefined
  let available: number | undefined, unavailable: number | undefined
  let advice: Record<string, unknown> | undefined
  if (inventoryId) {
    try {
      const stock = await load("/inventories/" + inventoryId + "/stock/fulfillment")
      if (stock.inventory_id != null && stock.inventory_id !== inventoryId)
        throw new SyncIssue("O inventário retornado não corresponde ao anúncio.")
      available = units(stock.available_quantity)
      unavailable = units(stock.not_available_quantity ?? stock.unavailable_quantity)
      if (available === undefined || unavailable === undefined)
        throw new SyncIssue("Faltam saldos de unidades livres ou bloqueadas.")
    } catch (cause) {
      error = diagnostic("Saldo Full", cause)
      available = unavailable = undefined
      if (cause instanceof SyncIssue && (cause.status === 429 || cause.status === 401)) throw cause
    }
  }
  if (userProductId) {
    try {
      advice = await load(
        "/marketplace/fbm/user-products/" + userProductId + "/replenishment?country=BR",
      )
      if (advice.user_product_id != null && identifier(advice.user_product_id) !== userProductId)
        throw new SyncIssue("A recomendação não corresponde ao produto.")
    } catch (cause) {
      advice = undefined
      warning = diagnostic("Sugestão de reposição Full", cause)
      if (cause instanceof SyncIssue && (cause.status === 429 || cause.status === 401)) throw cause
    }
  }
  const recommendation = object(advice?.recommendation)
  const suggested = object(recommendation.suggested_quantity)
  const verified = await ctx.runMutation(internal.fullChanges.verifyLink, {
    ...ref,
    inventoryId,
    userProductId,
    available,
    unavailable,
    suggested: suggested.type === "exact" ? units(suggested.value) : undefined,
    deadline: identifier(recommendation.replenishment_deadline) || undefined,
  })
  if (!verified) return { error: "Confira o vínculo do inventário com o produto." }
  return { inventoryId, error, warning }
}
async function demand(ctx: ActionCtx, lease: Lease, seller: string, load: Load, today: string) {
  const { rows, complete } = await scan(
    load,
    seller,
    earlier(today, 30) + "T00:00:00.000-03:00",
    earlier(today, 1) + "T23:59:59.999-03:00",
    true,
  )
  const demand = new Map<string, OrderLine>()
  for (const order of rows) {
    if (order.status !== "paid") continue
    for (const line of lines(order)) {
      const key = line.itemId + ":" + line.variationId
      demand.set(key, { ...line, quantity: line.quantity + (demand.get(key)?.quantity ?? 0) })
    }
  }
  await ctx.runMutation(internal.fullChanges.demand, {
    ...lease,
    periodEnd: today,
    complete,
    lines: [...demand.values()],
  })
  return complete
}
async function saveOrder(ctx: ActionCtx, lease: Lease, sellerId: string, load: Load, id: string) {
  const order = await readOrder(sellerId, load, id)
  await ctx.runMutation(internal.fullChanges.order, { ...lease, ...order })
}
async function operation(ctx: ActionCtx, lease: Lease, seller: string, data: unknown) {
  const entry = operationPayload(data, seller)
  if (entry) await ctx.runMutation(internal.fullChanges.operation, { ...lease, ...entry })
}
// The operations endpoint uses a short-lived scroll, not an offset. Keep the
// cursor opaque (URLSearchParams encodes it), and verify coverage before success.
async function operations(
  ctx: ActionCtx,
  lease: Lease,
  seller: string,
  load: Load,
  today: string,
  inventories: Set<string>,
) {
  if (!inventories.size) return
  const params = new URLSearchParams({
    seller_id: seller,
    inventory_id: [...inventories].join(","),
    date_from: earlier(today, 2),
    date_to: today,
    limit: "100",
  })
  const seen = new Set<string>()
  let total: number | undefined
  const partial = () =>
    new SyncIssue("Consulta de operações Full incompleta. Confira a sincronização.")
  for (let page = 0; page < 50; page++) {
    const data = await load("/stock/fulfillment/operations/search?" + params.toString())
    const paging = object(data.paging)
    const expected = units(paging.total ?? data.total)
    if (
      !Array.isArray(data.results) ||
      (total !== undefined && expected !== undefined && expected !== total)
    )
      throw partial()
    total ??= expected
    if (!data.results.length) {
      if (total !== undefined && seen.size !== total) throw partial()
      return
    }
    for (const raw of data.results) {
      const row = object(raw)
      const id = identifier(row.id ?? row.operation_id)
      if (
        !id ||
        seen.has(id) ||
        (row.seller_id != null && identifier(row.seller_id) !== seller) ||
        !inventories.has(identifier(row.inventory_id))
      )
        throw partial()
      seen.add(id)
      await operation(ctx, lease, seller, row)
    }
    if (total !== undefined && seen.size >= total) {
      if (seen.size !== total) throw partial()
      return
    }
    const next = data.scroll ?? paging.scroll
    if (typeof next !== "string" || !next) {
      if (total !== undefined || data.results.length >= (units(paging.limit) ?? 100))
        throw partial()
      return
    }
    params.set("scroll", next)
  }
  throw partial()
}
export const sync = internalAction({
  args: { id: v.id("fullConfig") },
  handler: async (ctx, a): Promise<void> => {
    const work = await ctx.runMutation(internal.fullChanges.start, a)
    if (!work) return
    const { c, account, inbox, links, reserved } = work
    const lease = { ...a, lease: work.lease }
    const seller = c.sellerId
    const completed: Array<{ id: Id<"fullInbox">; version: number; success: boolean }> = []
    const attempts = new Map<string, boolean>()
    const failedOrders = new Set<string>()
    const issues = new Map<string, string>()
    const report = (stage: string, reason: string) => {
      if (!issues.has(stage)) issues.set(stage, reason)
    }
    let warning: string | undefined, cursor: number | undefined, rotation: number | undefined
    const start = Date.now(),
      today = localDay(start)
    let stage =
      account.expiresAt <= start + 300000 ? "Renovação do acesso" : "Credencial do Mercado Livre"
    try {
      const load = fullBatchReader(
        loader(await accessToken(ctx, lease, account), AbortSignal.timeout(245000)),
      )
      stage = "Conta do Mercado Livre"
      const me = await load("/users/me")
      if (identifier(me.id) !== seller)
        throw new SyncIssue("O vendedor não corresponde à conta vinculada.")
      stage = "Vínculos dos anúncios"
      const offset = (c.rotation ?? 0) % Math.max(1, links.length)
      const batch = [...links.slice(offset), ...links.slice(0, offset)].slice(0, 10)
      const inventories = new Set<string>()
      for (const l of batch) {
        try {
          const result = await validateLink(ctx, lease, l, load)
          if (result.inventoryId) inventories.add(result.inventoryId)
          if (result.error) report(stage, result.error)
          warning ??= result.warning
        } catch (cause) {
          await ctx.runMutation(internal.fullChanges.verifyLink, {
            ...lease,
            linkId: l._id,
            issue: "Não foi possível confirmar o anúncio. Aguarde a próxima consulta.",
          })
          if (cause instanceof SyncIssue && (cause.status === 429 || cause.status === 401))
            throw cause
          report(stage, diagnostic(stage, cause))
        }
      }
      rotation = offset + batch.length
      // Deduplicate by order for the whole cycle (webhooks, reservations and
      // polling). Queue each individual failure, including siblings in a pack.
      let transient = false
      const apply = async (id: string) => {
        if (!/^\d{1,24}$/.test(id)) throw new SyncIssue("Pedido inválido.")
        if (attempts.has(id)) return attempts.get(id)!
        try {
          await saveOrder(ctx, lease, seller, load, id)
          attempts.set(id, true)
          return true
        } catch (cause) {
          const status = cause instanceof SyncIssue ? cause.status : undefined
          if (status === 401 || status === 429 || Date.now() > lease.lease - 30000) throw cause
          if (!status || status >= 500) transient = true
          report(stage, diagnostic(stage, cause))
          failedOrders.add(id)
          attempts.set(id, false)
          return false
        }
      }
      const applyBatch = async (ids: string[]) => {
        const fresh = ids.filter((id) => !attempts.has(id))
        const queued =
          work.checkQueue && fresh.length
            ? new Set<string>(
                await ctx.runQuery(internal.fullChanges.queuedOrders, {
                  ...lease,
                  orderIds: fresh,
                }),
              )
            : new Set<string>()
        for (const id of fresh) if (!queued.has(id)) await apply(id)
      }
      stage = "Notificações do Mercado Livre"
      for (const row of inbox) {
        let success = false
        try {
          if (row.resource.startsWith("/orders/")) success = await apply(row.resource.split("/")[2])
          else if (row.resource.startsWith("/shipments/")) {
            const orders = shipmentOrders(await load.association(row.resource + "/orders"), seller)
            await applyBatch([...orders])
            // Failed children have their own durable retry, so the shipment
            // itself can be acknowledged in the same transaction.
            success = true
          } else {
            await operation(ctx, lease, seller, await load(row.resource))
            success = true
          }
        } catch (cause) {
          if (cause instanceof SyncIssue && (cause.status === 429 || cause.status === 401))
            throw cause
          report(stage, diagnostic(stage, cause))
        }
        completed.push({ id: row._id, version: row.version, success })
      }
      stage = "Pedidos com reserva"
      for (const id of reserved) await apply(id)
      const from = Math.max(start - 30 * 86400000, (c.cursor ?? start - 86400000) - 300000)
      // A capped descending page must never move the checkpoint past an unread order.
      // Narrow busy periods from the oldest unprocessed time, including an overlap for late updates.
      let until = start
      stage = "Pesquisa de pedidos"
      for (let attempt = 0; attempt < 9; attempt++) {
        const block = await scan(
          load,
          seller,
          new Date(from).toISOString().replace(/Z$/, "-00:00"),
          new Date(until).toISOString().replace(/Z$/, "-00:00"),
          false,
        )
        if (block.complete) {
          stage = "Conferência de pedidos"
          await applyBatch(block.rows.map((row) => identifier(row.id)))
          if (
            !transient ||
            !block.rows.length ||
            block.rows.some((row) => attempts.get(identifier(row.id)))
          )
            cursor = until
          break
        }
        const narrower = Math.floor((from + until) / 2)
        if (narrower <= (c.cursor ?? from)) break
        until = narrower
      }
      if (!cursor) report(stage, "Consulta parcial de pedidos. Confira o volume antes de ativar.")
      else if (cursor < start)
        report(stage, "Há pedidos em processamento. Aguarde a próxima consulta.")
      stage = "Histórico de vendas"
      if (
        links.length &&
        (!c.historyAt || today !== localDay(c.historyAt) || start - c.historyAt >= 21600000)
      ) {
        try {
          if (!(await demand(ctx, lease, seller, load, today)))
            report(stage, "Histórico de vendas incompleto. Recomendações suspensas.")
        } catch (cause) {
          // Do not keep showing yesterday's (or an older same-day) demand as
          // complete when a required refresh fails.
          await ctx.runMutation(internal.fullChanges.demand, {
            ...lease,
            periodEnd: today,
            complete: false,
            lines: [],
          })
          if (cause instanceof SyncIssue && (cause.status === 429 || cause.status === 401))
            throw cause
          report(stage, diagnostic(stage, cause))
        }
      }
      if (work.hasInbound) {
        stage = "Operações Full"
        await operations(ctx, lease, seller, load, today, inventories)
      }
    } catch (cause) {
      report(stage, diagnostic(stage, cause))
    }
    await ctx.runMutation(internal.fullChanges.finish, {
      ...lease,
      completed,
      failedOrders: [...failedOrders],
      warning,
      error: [...issues.values()].join(" • ") || undefined,
      cursor,
      rotation,
    })
    if (cursor && cursor < start) await ctx.scheduler.runAfter(60000, internal.fullSync.sync, a)
  },
})
export const tick = internalAction({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, a): Promise<void> => {
    const page: { ids: Id<"fullConfig">[]; cursor: string | null } = await ctx.runQuery(
      internal.fullChanges.enabled,
      { cursor: a.cursor ?? null },
    )
    for (const id of page.ids) await ctx.scheduler.runAfter(0, internal.fullSync.sync, { id })
    if (page.cursor)
      await ctx.scheduler.runAfter(1000, internal.fullSync.tick, { cursor: page.cursor })
  },
})
