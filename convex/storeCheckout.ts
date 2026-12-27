import { v } from "convex/values"
import { businessDay } from "../lib/finance/payment-calendar"
import { closeTask, openTask } from "./ops"

import type { Doc, Id } from "./_generated/dataModel"
import { mutation, type MutationCtx } from "./_generated/server"
import { requireBranchOrganizationId } from "./branchOrganization"

const RESERVATION_TTL_MS = 1000 * 60 * 20

const paymentStatusValidator = v.union(
  v.literal("review"),
  v.literal("refunded"),
  v.literal("pending"),
  v.literal("paid"),
  v.literal("failed"),
  v.literal("cancelled"),
  v.literal("expired"),
)

type CartItemWithProduct = {
  item: Doc<"storeCartItems">
  product: Doc<"storeProducts">
  stock: Doc<"stockProducts">
}

function requireStoreServerKey(serverKey: string) {
  const expected = process.env.STORE_SERVER_KEY ?? process.env.TOKEN_ENCRYPTION_KEY
  if (!expected) {
    if (process.env.NODE_ENV === "test" && serverKey === "test-store-server-key") return
    throw new Error("STORE_SERVER_KEY nao configurado no Convex.")
  }
  if (serverKey !== expected) {
    throw new Error("Chave server-side invalida para operacao da loja.")
  }
}

async function findCartByHash(ctx: MutationCtx, cartTokenHash: string) {
  const branchOrganizationId = requireBranchOrganizationId()
  const carts = await ctx.db
    .query("storeCarts")
    .withIndex("by_organization_token", (q) =>
      q.eq("organizationId", branchOrganizationId).eq("cartTokenHash", cartTokenHash),
    )
    .order("desc")
    .take(10)

  const now = Date.now()
  return (
    carts.find((cart) => cart.status === "active" && cart.expiresAt > now) ??
    carts.find((cart) => cart.status === "ordered" && cart.expiresAt > now)
  )
}

async function activeReservedQuantity(
  ctx: MutationCtx,
  stockProductId: Id<"stockProducts">,
  now: number,
  excludingCartId?: Id<"storeCarts">,
) {
  const reservations = await ctx.db
    .query("storeInventoryReservations")
    .withIndex("by_stock_product_status", (q) =>
      q.eq("stockProductId", stockProductId).eq("status", "active"),
    )
    .take(201)
  if (reservations.length > 200) return Infinity

  return reservations.reduce((total, reservation) => {
    if (reservation.expiresAt <= now || reservation.cartId === excludingCartId) return total
    return total + reservation.quantity
  }, 0)
}

// Stock managed by Operação must not be debited again through a legacy store balance.
async function managedBySupply(ctx: MutationCtx, stock: Doc<"stockProducts">) {
  return (
    (await ctx.db
      .query("supplyInventory")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", stock._id))
      .first()) ??
    (await ctx.db
      .query("supplyInventory")
      .withIndex("by_organizationId_and_sku_and_variation", (q) =>
        q.eq("organizationId", stock.organizationId).eq("sku", stock.sku.trim().toUpperCase()),
      )
      .first())
  )
}

async function loadCartItems(ctx: MutationCtx, cartId: Id<"storeCarts">) {
  const items = await ctx.db
    .query("storeCartItems")
    .withIndex("by_cart", (q) => q.eq("cartId", cartId))
    .take(100)

  if (items.length === 0) throw new Error("Carrinho vazio.")

  const organizationId = requireBranchOrganizationId()
  const rows: CartItemWithProduct[] = []
  for (const item of items) {
    const product = await ctx.db.get(item.storeProductId)
    if (
      !product ||
      product.organizationId !== organizationId ||
      item.organizationId !== organizationId ||
      product.status !== "published"
    ) {
      throw new Error("Carrinho contem produto indisponivel.")
    }
    const stock = await ctx.db.get(product.stockProductId)
    if (!stock || stock.organizationId !== organizationId || (await managedBySupply(ctx, stock)))
      throw new Error("Estoque indisponível para a loja.")
    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0 ||
      rows.some((r) => r.stock._id === stock._id)
    )
      throw new Error("Confira os itens do carrinho.")
    rows.push({ item, product, stock })
  }

  return rows
}

async function calculateShipping(ctx: MutationCtx, args: { state: string; subtotal: number }) {
  const organizationId = requireBranchOrganizationId()
  const state = args.state.trim().toUpperCase()
  const stateRules = await ctx.db
    .query("storeShippingRules")
    .withIndex("by_organization_state_status", (q) =>
      q.eq("organizationId", organizationId).eq("state", state).eq("status", "active"),
    )
    .take(20)
  const genericRules = await ctx.db
    .query("storeShippingRules")
    .withIndex("by_organization_status", (q) =>
      q.eq("organizationId", organizationId).eq("status", "active"),
    )
    .take(50)

  const rules = [...stateRules, ...genericRules.filter((rule) => !rule.state)]
  const match = rules.find((rule) => {
    if (rule.minSubtotal !== undefined && args.subtotal < rule.minSubtotal) return false
    if (rule.maxSubtotal !== undefined && args.subtotal > rule.maxSubtotal) return false
    return true
  })

  if (match) {
    return {
      price: match.price,
      estimatedDaysMin: match.estimatedDaysMin,
      estimatedDaysMax: match.estimatedDaysMax,
    }
  }

  if (args.subtotal >= 299) {
    return { price: 0, estimatedDaysMin: 4, estimatedDaysMax: 8 }
  }

  return { price: state === "SP" ? 14.9 : 24.9, estimatedDaysMin: 5, estimatedDaysMax: 10 }
}

async function upsertCustomer(
  ctx: MutationCtx,
  args: {
    organizationId: Id<"organizations">
    clerkUserId?: string
    email: string
    name: string
    phone?: string
  },
) {
  const email = args.email.trim().toLowerCase()
  const now = Date.now()
  // A delivery email does not authorize edits to another customer's profile.
  const existing = args.clerkUserId
    ? await ctx.db
        .query("storeCustomers")
        .withIndex("by_organization_clerk_user", (q) =>
          q.eq("organizationId", args.organizationId).eq("clerkUserId", args.clerkUserId),
        )
        .first()
    : null

  if (existing) {
    await ctx.db.patch(existing._id, {
      clerkUserId: args.clerkUserId ?? existing.clerkUserId,
      organizationId: args.organizationId,
      email,
      name: args.name.trim(),
      phone: args.phone?.trim() || existing.phone,
      updatedAt: now,
    })
    return existing._id
  }

  return await ctx.db.insert("storeCustomers", {
    organizationId: args.organizationId,
    clerkUserId: args.clerkUserId,
    email,
    name: args.name.trim(),
    phone: args.phone?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  })
}

async function ensureStoreCategory(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  fallbackUserId: string,
  kind: "expense" | "income",
) {
  const name = kind === "income" ? "Vendas loja propria" : "Estornos da loja própria"
  const categories = await ctx.db
    .query("categories")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .take(100)
  const existing = categories.find(
    (category) => category.kind === kind && category.name.toLowerCase() === name.toLowerCase(),
  )
  if (existing) return existing._id

  const now = Date.now()
  return await ctx.db.insert("categories", {
    userId: fallbackUserId,
    organizationId,
    createdByUserId: fallbackUserId,
    name,
    kind,
    createdAt: now,
    updatedAt: now,
  })
}

async function getOrderItems(ctx: MutationCtx, orderId: Id<"storeOrders">) {
  return await ctx.db
    .query("storeOrderItems")
    .withIndex("by_order", (q) => q.eq("orderId", orderId))
    .take(100)
}

async function releaseActiveReservationsForCart(ctx: MutationCtx, cartId: Id<"storeCarts">) {
  const reservations = await ctx.db
    .query("storeInventoryReservations")
    .withIndex("by_cart", (q) => q.eq("cartId", cartId))
    .take(100)

  for (const reservation of reservations) {
    if (reservation.status === "active") {
      await ctx.db.patch(reservation._id, { status: "released" })
    }
  }
}

export const createPendingOrder = mutation({
  args: {
    cartTokenHash: v.string(),
    clerkUserId: v.optional(v.string()),
    customer: v.object({
      email: v.string(),
      name: v.string(),
      phone: v.optional(v.string()),
    }),
    shippingAddress: v.object({
      name: v.string(),
      phone: v.optional(v.string()),
      zipCode: v.string(),
      street: v.string(),
      number: v.string(),
      complement: v.optional(v.string()),
      district: v.string(),
      city: v.string(),
      state: v.string(),
    }),
  },
  handler: async (ctx, args) => {
    const branchOrganizationId = requireBranchOrganizationId()
    const clerkUserId = (await ctx.auth.getUserIdentity())?.subject
    if (args.clerkUserId !== undefined && args.clerkUserId !== clerkUserId)
      throw new Error("Sessão da compra inválida. Entre novamente.")
    if (!args.customer.email.includes("@")) throw new Error("Email invalido.")
    if (!args.customer.name.trim()) throw new Error("Nome obrigatorio.")

    const cart = await findCartByHash(ctx, args.cartTokenHash)
    if (!cart) throw new Error("Carrinho nao encontrado.")

    const existingOrder = await ctx.db
      .query("storeOrders")
      .withIndex("by_cart", (q) => q.eq("cartId", cart._id))
      .first()
    if (existingOrder) {
      if (
        existingOrder.organizationId !== branchOrganizationId ||
        existingOrder.clerkUserId !== clerkUserId ||
        existingOrder.paymentStatus !== "pending" ||
        existingOrder.createdAt + RESERVATION_TTL_MS <= Date.now()
      )
        throw new Error("Este carrinho não está disponível para a compra.")
      const items = await getOrderItems(ctx, existingOrder._id)
      return { order: existingOrder, items, reused: true }
    }

    const items = await loadCartItems(ctx, cart._id)
    const now = Date.now()
    for (const row of items) {
      const reserved = await activeReservedQuantity(ctx, row.stock._id, now, cart._id)
      const available = Math.max(0, row.stock.quantity - reserved)
      if (row.item.quantity > available) {
        throw new Error(`Estoque insuficiente para ${row.product.title}.`)
      }
    }

    await releaseActiveReservationsForCart(ctx, cart._id)

    const subtotal = items.reduce((total, row) => total + row.item.quantity * row.product.price, 0)
    const shipping = await calculateShipping(ctx, {
      state: args.shippingAddress.state,
      subtotal,
    })
    const discountTotal = 0
    const grandTotal = Math.round((subtotal + shipping.price - discountTotal) * 100) / 100
    const customerId = await upsertCustomer(ctx, {
      organizationId: branchOrganizationId,
      clerkUserId,
      email: args.customer.email,
      name: args.customer.name,
      phone: args.customer.phone,
    })
    const shippingAddressId = await ctx.db.insert("storeAddresses", {
      organizationId: branchOrganizationId,
      customerId,
      name: args.shippingAddress.name.trim() || args.customer.name.trim(),
      phone: args.shippingAddress.phone?.trim() || args.customer.phone?.trim() || undefined,
      zipCode: args.shippingAddress.zipCode.trim(),
      street: args.shippingAddress.street.trim(),
      number: args.shippingAddress.number.trim(),
      complement: args.shippingAddress.complement?.trim() || undefined,
      district: args.shippingAddress.district.trim(),
      city: args.shippingAddress.city.trim(),
      state: args.shippingAddress.state.trim().toUpperCase(),
    })

    const orderNumber = `BC-${now.toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
    const orderId = await ctx.db.insert("storeOrders", {
      organizationId: branchOrganizationId,
      orderNumber,
      cartId: cart._id,
      customerId,
      clerkUserId,
      email: args.customer.email.trim().toLowerCase(),
      status: "pending",
      paymentStatus: "pending",
      fulfillmentStatus: "reserved",
      subtotal,
      shippingTotal: shipping.price,
      discountTotal,
      grandTotal,
      shippingAddressId,
      createdAt: now,
      updatedAt: now,
    })

    const orderItems = []
    const expiresAt = now + RESERVATION_TTL_MS
    for (const row of items) {
      const total = row.item.quantity * row.product.price
      const orderItemId = await ctx.db.insert("storeOrderItems", {
        organizationId: branchOrganizationId,
        orderId,
        storeProductId: row.product._id,
        stockProductId: row.stock._id,
        titleSnapshot: row.product.title,
        skuSnapshot: row.stock.sku,
        quantity: row.item.quantity,
        unitPrice: row.product.price,
        total,
      })
      await ctx.db.insert("storeInventoryReservations", {
        organizationId: branchOrganizationId,
        orderId,
        cartId: cart._id,
        stockProductId: row.stock._id,
        quantity: row.item.quantity,
        status: "active",
        expiresAt,
        createdAt: now,
      })
      const orderItem = await ctx.db.get(orderItemId)
      if (orderItem) orderItems.push(orderItem)
    }

    await ctx.db.patch(cart._id, {
      status: "ordered",
      customerEmail: args.customer.email.trim().toLowerCase(),
      updatedAt: now,
    })

    const order = await ctx.db.get(orderId)
    return { order, items: orderItems, shipping, reused: false }
  },
})

export const attachPaymentPreference = mutation({
  args: {
    serverKey: v.string(),
    orderId: v.id("storeOrders"),
    mpPreferenceId: v.string(),
  },
  handler: async (ctx, args) => {
    requireStoreServerKey(args.serverKey)
    const order = await ctx.db.get(args.orderId)
    if (
      !order ||
      order.organizationId !== requireBranchOrganizationId() ||
      order.paymentStatus !== "pending" ||
      order.createdAt + RESERVATION_TTL_MS <= Date.now() ||
      !args.mpPreferenceId.trim()
    )
      throw new Error("Pedido pendente não encontrado.")
    // Two checkout requests may finish out of order. Only expose the first preference.
    if (order.mpPreferenceId) return { ok: true, preferenceId: order.mpPreferenceId }
    await ctx.db.patch(order._id, {
      mpPreferenceId: args.mpPreferenceId,
      updatedAt: Date.now(),
    })
    return { ok: true, preferenceId: args.mpPreferenceId }
  },
})

type Order = Doc<"storeOrders">
type PaymentStatus = Doc<"storePaymentAttempts">["status"]

// Validate all lines before touching any reservation, movement or cash entry.
async function reservedSale(ctx: MutationCtx, order: Order, now: number) {
  if (
    order.status !== "pending" ||
    order.paymentStatus !== "pending" ||
    order.fulfillmentStatus !== "reserved"
  )
    return null
  const items = await ctx.db
    .query("storeOrderItems")
    .withIndex("by_order", (q) => q.eq("orderId", order._id))
    .take(101)
  const reservations = await ctx.db
    .query("storeInventoryReservations")
    .withIndex("by_order", (q) => q.eq("orderId", order._id))
    .take(101)
  if (!items.length || items.length > 100 || items.length !== reservations.length) return null
  const remaining = new Map(reservations.map((r) => [r.stockProductId, r]))
  const rows = []
  for (const item of items) {
    const r = remaining.get(item.stockProductId)
    if (
      !r ||
      r.organizationId !== order.organizationId ||
      r.cartId !== order.cartId ||
      r.status !== "active" ||
      r.expiresAt <= now ||
      r.quantity !== item.quantity ||
      item.organizationId !== order.organizationId ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0
    )
      return null
    remaining.delete(item.stockProductId)
    const stock = await ctx.db.get(item.stockProductId)
    if (
      !stock ||
      stock.organizationId !== order.organizationId ||
      stock.sku !== item.skuSnapshot ||
      !Number.isSafeInteger(stock.quantity) ||
      stock.quantity < item.quantity ||
      stock.quantity < (await activeReservedQuantity(ctx, stock._id, now)) ||
      (await managedBySupply(ctx, stock))
    )
      return null
    rows.push({ item, stock, reservationId: r._id })
  }
  return rows
}
async function storeTransaction(ctx: MutationCtx, order: Order, line: "order" | "refund") {
  return ctx.db
    .query("transactions")
    .withIndex("by_organization_external_order_item", (q) =>
      q
        .eq("organizationId", order.organizationId)
        .eq("externalOrderId", order.orderNumber)
        .eq("externalItemId", line),
    )
    .unique()
}
async function postTransaction(
  ctx: MutationCtx,
  order: Order,
  userId: string,
  original?: Doc<"transactions">,
) {
  const kind = original ? "expense" : "income"
  const categoryId = await ensureStoreCategory(ctx, order.organizationId, userId, kind)
  await ctx.db.insert("transactions", {
    userId,
    organizationId: order.organizationId,
    createdByUserId: userId,
    kind,
    amount: Math.round(order.grandTotal * 100) / 100,
    date: businessDay(),
    description: (original ? "Estorno" : "Receita") + " loja propria " + order.orderNumber,
    categoryId,
    origin: "Loja propria",
    createdAt: Date.now(),
    // The buyer’s payment method is not a purchase on the company card.
    payStatus: "paid",
    externalSource: "store",
    externalOrderId: order.orderNumber,
    externalItemId: original ? "refund" : "order",
    linkedSourceTransactionId: original?._id,
  })
}

export const applyMercadoPagoPayment = mutation({
  args: {
    serverKey: v.string(),
    orderNumber: v.optional(v.string()),
    mpPreferenceId: v.optional(v.string()),
    mpPaymentId: v.string(),
    status: paymentStatusValidator,
    rawStatus: v.optional(v.string()),
    amount: v.number(),
    currency: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireStoreServerKey(args.serverKey)
    const organizationId = requireBranchOrganizationId()
    const { mpPaymentId, orderNumber, mpPreferenceId, status, amount, currency } = args
    if (!mpPaymentId.trim() || mpPaymentId.length > 128 || !Number.isFinite(amount))
      throw new Error("Pagamento inválido.")
    const previous = await ctx.db
      .query("storePaymentAttempts")
      .withIndex("by_organization_provider_payment", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("provider", "mercado_pago")
          .eq("providerPaymentId", mpPaymentId),
      )
      .unique()
    const order = orderNumber
      ? await ctx.db
          .query("storeOrders")
          .withIndex("by_organization_order_number", (q) =>
            q.eq("organizationId", organizationId).eq("orderNumber", orderNumber),
          )
          .unique()
      : mpPreferenceId
        ? await ctx.db
            .query("storeOrders")
            .withIndex("by_organization_payment", (q) =>
              q.eq("organizationId", organizationId).eq("mpPreferenceId", mpPreferenceId),
            )
            .unique()
        : previous
          ? await ctx.db.get(previous.orderId)
          : null
    if (!order || order.organizationId !== organizationId)
      throw new Error("Pedido não encontrado para o pagamento.")
    if (previous && previous.orderId !== order._id)
      throw new Error("Pagamento já associado a outro pedido.")
    const now = Date.now()
    const result = (idempotent: boolean) => ({ ok: true, idempotent, orderId: order._id })
    const saveAttempt = async (next: PaymentStatus) => {
      const change = { status: next, amount, currency, rawStatus: args.rawStatus, updatedAt: now }
      if (previous) await ctx.db.patch(previous._id, change)
      else
        await ctx.db.insert("storePaymentAttempts", {
          organizationId,
          orderId: order._id,
          provider: "mercado_pago",
          providerPaymentId: mpPaymentId,
          providerPreferenceId: mpPreferenceId ?? order.mpPreferenceId,
          createdAt: now,
          ...change,
        })
    }
    const release = async () => {
      const holds = await ctx.db
        .query("storeInventoryReservations")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .take(100)
      for (const hold of holds)
        if (hold.organizationId === organizationId && hold.status === "active")
          await ctx.db.patch(hold._id, { status: "released" })
    }
    const reviewRef = "store-payment:" + mpPaymentId
    const pendingReview = (ref: string) =>
      ctx.db
        .query("opsTasks")
        .withIndex("by_org_ref", (q) => q.eq("organizationId", organizationId).eq("ref", ref))
        .first()
    const review = async (reason: string, ref = reviewRef) => {
      const task = await pendingReview(ref)
      if (!task) {
        await openTask(
          ctx,
          { organizationId, authUserId: "system:store" },
          {
            area: "finance",
            kind: "discrepancy",
            ref,
            title: "Conferir pagamento da loja " + order.orderNumber,
            detail:
              reason +
              " Confira o pagamento " +
              mpPaymentId +
              " no Mercado Pago antes de liberar o pedido ou registrar qualquer ajuste. Valor informado " +
              (currency || "sem moeda") +
              " " +
              amount.toFixed(2) +
              ". Total esperado R$ " +
              order.grandTotal.toFixed(2) +
              ".",
          },
        )
        if (previous?.status !== "paid") await saveAttempt("review")
        if (
          order.paymentStatus !== "paid" &&
          order.paymentStatus !== "refunded" &&
          order.paymentStatus !== "review"
        ) {
          await release()
          await ctx.db.patch(order._id, {
            paymentStatus: "review",
            fulfillmentStatus: "cancelled",
            mpPaymentId,
            updatedAt: now,
          })
        }
      }
      return { ...result(!!task), review: true }
    }
    if (previous?.status === "refunded") return result(true)
    if (previous?.status === "review") return { ...result(true), review: true }
    if (mpPreferenceId && order.mpPreferenceId && mpPreferenceId !== order.mpPreferenceId) {
      if (status !== "paid" && status !== "refunded" && status !== "review") return result(true)
      return review("A preferência não corresponde ao pedido.")
    }
    if (status === "review") return review("Pagamento com contestação ou devolução a conferir.")
    const cents = Math.round(amount * 100)
    if (
      (status === "paid" || status === "refunded") &&
      (currency !== "BRL" ||
        !Number.isSafeInteger(cents) ||
        cents <= 0 ||
        Math.abs(amount * 100 - cents) > 1e-6 ||
        cents !== Math.round(order.grandTotal * 100))
    )
      return review("Valor ou moeda divergente.")
    if (status === "refunded") {
      if (
        order.paymentStatus !== "paid" ||
        order.mpPaymentId !== mpPaymentId ||
        previous?.status !== "paid"
      )
        return review("Estorno sem pagamento confirmado correspondente.")
      const original = await storeTransaction(ctx, order, "order")
      if (
        !original ||
        original.kind !== "income" ||
        original.externalSource !== "store" ||
        Math.round(original.amount * 100) !== cents ||
        (await storeTransaction(ctx, order, "refund"))
      )
        return review("Estorno exige conferência do lançamento original.")
      const priorReview = await pendingReview(reviewRef)
      if (priorReview && (priorReview.status !== "open" || priorReview.version !== 1))
        return review(
          "Estorno integral após intervenção manual. Concilie o ajuste anterior antes de lançar.",
          reviewRef + ":refund",
        )
      if (priorReview)
        await closeTask(ctx, { organizationId, authUserId: "system:store" }, priorReview._id)
      // Returning money does not establish that any physical item came back.
      await postTransaction(ctx, order, original.userId, original)
      await saveAttempt("refunded")
      await ctx.db.patch(order._id, {
        paymentStatus: "refunded",
        status: "cancelled",
        fulfillmentStatus:
          order.fulfillmentStatus === "shipped" || order.fulfillmentStatus === "delivered"
            ? order.fulfillmentStatus
            : "cancelled",
        updatedAt: now,
      })
      return result(false)
    }
    if (previous?.status === "paid") return result(true)
    if (status === "paid") {
      const rows = await reservedSale(ctx, order, now)
      if (!rows || (await storeTransaction(ctx, order, "order")))
        return review("Pagamento aprovado sem reserva válida, saldo livre ou pedido pendente.")
      await saveAttempt("paid")
      for (const { stock, item, reservationId } of rows) {
        await ctx.db.patch(reservationId, { status: "consumed" })
        await ctx.db.patch(stock._id, { quantity: stock.quantity - item.quantity, updatedAt: now })
        await ctx.db.insert("stockMovements", {
          userId: stock.userId,
          organizationId,
          createdByUserId: stock.userId,
          productId: stock._id,
          type: "sale",
          quantity: item.quantity,
          date: businessDay(),
          unitPrice: item.unitPrice,
          note: "Pedido loja " + order.orderNumber,
          externalSource: "store",
          externalOrderId: order.orderNumber,
          externalItemId: String(item._id),
          createdAt: now,
        })
      }
      await postTransaction(ctx, order, rows[0].stock.userId)
      await ctx.db.patch(order._id, {
        status: "confirmed",
        paymentStatus: "paid",
        fulfillmentStatus: "processing",
        mpPaymentId,
        updatedAt: now,
      })
      return result(false)
    }
    if (order.paymentStatus !== "pending" || previous?.status === status) return result(true)
    await saveAttempt(status)
    // A late rejection for a different attempt must not release the current hold.
    if (status !== "pending" && order.mpPaymentId && order.mpPaymentId !== mpPaymentId)
      return result(false)
    if (status !== "pending") await release()
    await ctx.db.patch(order._id, {
      status:
        status === "expired"
          ? "payment_expired"
          : status === "cancelled"
            ? "cancelled"
            : order.status,
      paymentStatus: status,
      fulfillmentStatus: status === "pending" ? order.fulfillmentStatus : "cancelled",
      mpPaymentId,
      updatedAt: now,
    })
    return result(false)
  },
})
