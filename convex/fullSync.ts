"use node"

import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, type ActionCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { decryptToken, encryptToken, isEncrypted } from "../lib/crypto/token-cipher"
import { earlier, localDay } from "../lib/mercadolivre/full-planning"
import {
  identifier,
  lines,
  movement,
  object,
  operationPayload,
  units,
  type OrderLine,
} from "../lib/mercadolivre/full-api"

const apiRoot = "https://api.mercadolibre.com"
const secret = (s: string) => (isEncrypted(s) ? decryptToken(s) : s)
type Lease = { id: Id<"fullConfig">; lease: number }
type Load = (path: string) => Promise<Record<string, unknown>>
async function accessToken(ctx: ActionCtx, lease: Lease, account: Doc<"mercadoLivreAccounts">) {
  if (account.expiresAt > Date.now() + 300000) return secret(account.accessToken)
  const client_id = process.env.MERCADO_LIVRE_CLIENT_ID,
    client_secret = process.env.MERCADO_LIVRE_CLIENT_SECRET
  if (!client_id || !client_secret || !process.env.TOKEN_ENCRYPTION_KEY) throw Error("OAuth")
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
  if (!response.ok) throw Error("OAuth")
  const data = object(await response.json())
  if (
    identifier(data.user_id) !== account.mlUserId ||
    !units(data.expires_in) ||
    typeof data.access_token !== "string" ||
    typeof data.refresh_token !== "string"
  )
    throw Error("OAuth")
  const accepted = await ctx.runMutation(internal.fullChanges.refresh, {
    ...lease,
    accountId: account._id,
    updatedAt: account.updatedAt,
    expiresIn: Number(data.expires_in),
    accessToken: encryptToken(data.access_token),
    refreshToken: encryptToken(data.refresh_token),
  })
  if (!accepted) throw Error("OAuth")
  return data.access_token
}
function loader(token: string): Load {
  return async (path) => {
    const response = await fetch(apiRoot + path, {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(9000),
    })
    if (!response.ok) throw Error("Consulta interrompida.")
    return object(await response.json())
  }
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
    return false
  }
  const inventoryId = identifier(selected.inventory_id) || undefined
  const userProductId = identifier(selected.user_product_id) || undefined
  const stock = inventoryId
    ? await load("/inventories/" + inventoryId + "/stock/fulfillment").catch(() => null)
    : null
  const available =
    stock && (!stock.inventory_id || stock.inventory_id === inventoryId)
      ? units(stock.available_quantity)
      : undefined
  const unavailable =
    available === undefined
      ? undefined
      : units(stock?.not_available_quantity ?? stock?.unavailable_quantity)
  const advice = userProductId
    ? await load(
        "/marketplace/fbm/user-products/" + userProductId + "/replenishment?country=BR",
      ).catch(() => null)
    : null
  const recommendation = object(advice?.recommendation)
  const suggested = object(recommendation.suggested_quantity)
  await ctx.runMutation(internal.fullChanges.verifyLink, {
    ...ref,
    inventoryId,
    userProductId,
    available,
    unavailable,
    suggested: suggested.type === "exact" ? units(suggested.value) : undefined,
    deadline: identifier(recommendation.replenishment_deadline) || undefined,
  })
  return true
}
async function scan(load: Load, seller: string, from: string, to: string, history: boolean) {
  const out = new Map<string, Record<string, unknown>>()
  const field = history ? "order.date_created" : "order.date_last_updated"
  let next = 0
  const cap = history ? 2000 : 100
  while (next < cap) {
    const params = new URLSearchParams({
      seller,
      limit: "50",
      offset: String(next),
      sort: "date_desc",
      [field + ".from"]: from,
      [field + ".to"]: to,
    })
    const page = await load("/orders/search?" + params.toString())
    const total = units(object(page.paging).total)
    if (!Array.isArray(page.results) || total === undefined) throw Error("Página incompleta.")
    for (const val of page.results) {
      const item = object(val),
        id = identifier(item.id)
      if (!id || identifier(object(item.seller).id) !== seller) throw Error("Conta inconsistente.")
      out.set(id, item)
    }
    next += page.results.length
    if (next >= total) return { rows: [...out.values()], complete: out.size === total }
    if (!page.results.length) break
  }
  return { rows: [...out.values()], complete: false }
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
  const order = await load("/orders/" + id)
  if (identifier(order.id) !== id || identifier(object(order.seller).id) !== sellerId)
    throw Error("Conta inconsistente.")
  const shipment = identifier(object(order.shipping).id)
  const pack = shipment ? await load("/shipments/" + shipment) : null
  const kind = movement(sellerId, order, pack)
  const created = Date.parse(String(order.date_created))
  const changed = Math.max(
    Date.parse(String(order.last_updated ?? order.date_last_updated)) || created,
    Date.parse(String(pack?.last_updated)) || 0,
  )
  await ctx.runMutation(internal.fullChanges.order, {
    ...lease,
    orderId: id,
    created,
    changed,
    kind,
    lines: lines(order),
  })
}
async function operation(ctx: ActionCtx, lease: Lease, seller: string, data: unknown) {
  const entry = operationPayload(data, seller)
  if (entry) await ctx.runMutation(internal.fullChanges.operation, { ...lease, ...entry })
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
    let error: string | undefined, cursor: number | undefined, rotation: number | undefined
    const start = Date.now(),
      today = localDay(start)
    try {
      const load = loader(await accessToken(ctx, lease, account))
      const me = await load("/users/me")
      if (identifier(me.id) !== seller) throw Error("Vendedor divergente.")
      const offset = (c.rotation ?? 0) % Math.max(1, links.length)
      const batch = [...links.slice(offset), ...links.slice(0, offset)].slice(0, 10)
      for (const l of batch) {
        const valid = await validateLink(ctx, lease, l, load).catch(() => false)
        if (!valid) error = "Há vínculos pendentes. Confira a conta e as variações."
      }
      rotation = offset + batch.length
      const done = new Set<string>()
      const apply = async (id: string) => {
        if (!/^\d+$/.test(id)) throw Error("Pedido inválido.")
        if (done.has(id)) return
        await saveOrder(ctx, lease, seller, load, id)
        done.add(id)
      }
      for (const row of inbox) {
        let success = false
        try {
          if (row.resource.startsWith("/orders/")) await apply(row.resource.split("/")[2])
          else if (row.resource.startsWith("/shipments/")) {
            const shipment = await load(row.resource)
            if (identifier(shipment.sender_id ?? object(shipment.sender).id) !== seller)
              throw Error("Vendedor divergente.")
            await apply(identifier(shipment.order_id))
          } else await operation(ctx, lease, seller, await load(row.resource))
          success = true
        } catch {
          error = "Há notificações pendentes de conferência."
        }
        completed.push({ id: row._id, version: row.version, success })
      }
      for (const id of reserved) await apply(id)
      const from = Math.max(start - 30 * 86400000, (c.cursor ?? start - 86400000) - 300000)
      // A capped descending page must never move the checkpoint past an unread order.
      // Narrow busy periods from the oldest unprocessed time, including an overlap for late updates.
      let until = start
      for (let attempt = 0; attempt < 9; attempt++) {
        const block = await scan(
          load,
          seller,
          new Date(from).toISOString(),
          new Date(until).toISOString(),
          false,
        )
        if (block.complete) {
          for (const row of block.rows) await apply(identifier(row.id))
          cursor = until
          break
        }
        const narrower = Math.floor((from + until) / 2)
        if (narrower <= (c.cursor ?? from)) break
        until = narrower
      }
      if (!cursor) error = "Consulta parcial de pedidos. Confira o volume antes de ativar."
      else if (cursor < start) error = "Há pedidos em processamento. Aguarde a próxima consulta."
      if (
        links.length &&
        (!c.historyAt || today !== localDay(c.historyAt) || start - c.historyAt >= 21600000)
      ) {
        if (!(await demand(ctx, lease, seller, load, today)))
          error = "Histórico de vendas incompleto. Recomendações suspensas."
      }
      const numbers = batch.map((l) => l.inventoryId).filter(Boolean)
      if (numbers.length) {
        const params = new URLSearchParams({
          seller_id: seller,
          inventory_id: [...new Set(numbers)].join(","),
          date_from: earlier(today, 2),
          date_to: today,
        })
        const ops = await load("/stock/fulfillment/operations/search?" + params.toString()).catch(
          () => null,
        )
        if (ops && Array.isArray(ops.results))
          for (const op of ops.results.slice(0, 100)) await operation(ctx, lease, seller, op)
      }
    } catch {
      error =
        "Não foi possível concluir. Confira a conexão do ML, as permissões e a configuração do servidor."
    }
    await ctx.runMutation(internal.fullChanges.finish, {
      ...lease,
      completed,
      error,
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
