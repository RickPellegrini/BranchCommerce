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
  object,
  operationPayload,
  shipmentOrders,
  units,
  type OrderLine,
} from "../lib/mercadolivre/full-api"

import {
  apiRoot,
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
async function accessToken(ctx: ActionCtx, lease: Lease, account: Doc<"mercadoLivreAccounts">) {
  if (account.expiresAt > Date.now() + 300000) return secret(account.accessToken)
  const client_id = process.env.MERCADO_LIVRE_CLIENT_ID,
    client_secret = process.env.MERCADO_LIVRE_CLIENT_SECRET
  requireKey()
  if (!client_id || !client_secret)
    throw new SyncIssue(
      "Falta configurar o ID ou o segredo do aplicativo do Mercado Livre no Convex.",
    )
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
    ...lease,
    accountId: account._id,
    updatedAt: account.updatedAt,
    expiresIn: Number(data.expires_in),
    accessToken: encryptToken(data.access_token),
    refreshToken: encryptToken(data.refresh_token),
  })
  if (!accepted)
    throw new SyncIssue("A conexão mudou durante a renovação. Aguarde outra sincronização.")
  return data.access_token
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
    let stage =
      account.expiresAt <= start + 300000 ? "Renovação do acesso" : "Credencial do Mercado Livre"
    try {
      const load = loader(await accessToken(ctx, lease, account))
      stage = "Conta do Mercado Livre"
      const me = await load("/users/me")
      if (identifier(me.id) !== seller)
        throw new SyncIssue("O vendedor não corresponde à conta vinculada.")
      stage = "Vínculos dos anúncios"
      const offset = (c.rotation ?? 0) % Math.max(1, links.length)
      const batch = [...links.slice(offset), ...links.slice(0, offset)].slice(0, 10)
      for (const l of batch) {
        try {
          const valid = await validateLink(ctx, lease, l, load)
          if (!valid) error ??= "Há vínculos pendentes. Confira a conta e as variações."
        } catch (cause) {
          error ??= diagnostic(stage, cause)
        }
      }
      rotation = offset + batch.length
      const done = new Set<string>()
      const apply = async (id: string) => {
        if (!/^\d+$/.test(id)) throw Error("Pedido inválido.")
        if (done.has(id)) return
        await saveOrder(ctx, lease, seller, load, id)
        done.add(id)
      }
      stage = "Notificações do Mercado Livre"
      for (const row of inbox) {
        let success = false
        try {
          if (row.resource.startsWith("/orders/")) await apply(row.resource.split("/")[2])
          else if (row.resource.startsWith("/shipments/")) {
            const orders = shipmentOrders(await load.association(row.resource + "/orders"), seller)
            for (const orderId of orders) await apply(orderId)
          } else await operation(ctx, lease, seller, await load(row.resource))
          success = true
        } catch (cause) {
          error ??= diagnostic(stage, cause)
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
          for (const row of block.rows) await apply(identifier(row.id))
          cursor = until
          break
        }
        const narrower = Math.floor((from + until) / 2)
        if (narrower <= (c.cursor ?? from)) break
        until = narrower
      }
      if (!cursor) error ??= "Consulta parcial de pedidos. Confira o volume antes de ativar."
      else if (cursor < start) error ??= "Há pedidos em processamento. Aguarde a próxima consulta."
      stage = "Histórico de vendas"
      if (
        links.length &&
        (!c.historyAt || today !== localDay(c.historyAt) || start - c.historyAt >= 21600000)
      ) {
        if (!(await demand(ctx, lease, seller, load, today)))
          error ??= "Histórico de vendas incompleto. Recomendações suspensas."
      }
      stage = "Operações Full"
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
    } catch (cause) {
      error = diagnostic(stage, cause)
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
