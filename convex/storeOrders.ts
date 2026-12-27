import { v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import { query, type QueryCtx } from "./_generated/server"
import { requireBranchOrganizationId } from "./branchOrganization"
import { requireOrgPermission } from "./tenant"

async function listOrderItems(ctx: QueryCtx, orderId: Id<"storeOrders">) {
  return await ctx.db
    .query("storeOrderItems")
    .withIndex("by_order", (q) => q.eq("orderId", orderId))
    .take(100)
}

async function toPublicOrder(ctx: QueryCtx, order: Doc<"storeOrders">) {
  const items = await listOrderItems(ctx, order._id)
  const address = await ctx.db.get(order.shippingAddressId)

  return {
    order: {
      orderNumber: order.orderNumber,
      email: order.email,
      status: order.status,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      subtotal: order.subtotal,
      shippingTotal: order.shippingTotal,
      discountTotal: order.discountTotal,
      grandTotal: order.grandTotal,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    },
    items: items
      .filter((item) => item.organizationId === order.organizationId)
      .map((item) => ({
        title: item.titleSnapshot,
        sku: item.skuSnapshot,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        total: item.total,
      })),
    shippingAddress:
      address &&
      address.organizationId === order.organizationId &&
      address.customerId === order.customerId
        ? {
            city: address.city,
            state: address.state,
            zipCode: address.zipCode,
          }
        : null,
  }
}

export const getPublicOrderStatus = query({
  args: {
    orderNumber: v.string(),
    cartTokenHash: v.optional(v.string()),
    email: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const branchOrganizationId = requireBranchOrganizationId()
    const order = await ctx.db
      .query("storeOrders")
      .withIndex("by_organization_order_number", (q) =>
        q.eq("organizationId", branchOrganizationId).eq("orderNumber", args.orderNumber),
      )
      .first()
    if (!order) return null

    if (order.clerkUserId !== undefined) {
      const identity = await ctx.auth.getUserIdentity()
      if (!identity || identity.subject !== order.clerkUserId) return null
    } else {
      // Only the browser holding the checkout cookie can reopen a guest order.
      // The optional email parameter is accepted for older clients, never as a credential.
      if (!args.cartTokenHash) return null
      const cart = await ctx.db.get(order.cartId)
      if (
        !cart ||
        cart.organizationId !== branchOrganizationId ||
        cart.cartTokenHash !== args.cartTokenHash ||
        cart.expiresAt <= Date.now()
      )
        return null
    }

    return await toPublicOrder(ctx, order)
  },
})

export const listCustomerOrders = query({
  args: {
    clerkUserId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    // Clerk is the sole configured issuer. Existing orders store the Clerk subject.
    // A stale client hint can only narrow access while the browser switches accounts.
    if (!identity || (args.clerkUserId !== undefined && args.clerkUserId !== identity.subject))
      return []
    const limit = Math.min(Math.max(Math.trunc(args.limit ?? 20), 1), 50)
    const branchOrganizationId = requireBranchOrganizationId()
    const orders = await ctx.db
      .query("storeOrders")
      .withIndex("by_organizationId_and_clerkUserId", (q) =>
        q.eq("organizationId", branchOrganizationId).eq("clerkUserId", identity.subject),
      )
      .order("desc")
      .take(limit)

    return await Promise.all(orders.map((order) => toPublicOrder(ctx, order)))
  },
})

export const listAdminOrders = query({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 100)
    const statuses = ["pending", "confirmed", "cancelled", "payment_expired"] as const
    const rows = []
    const branchOrganizationId = requireBranchOrganizationId()
    await requireOrgPermission(ctx, "store:manage", branchOrganizationId)

    for (const status of statuses) {
      const orders = await ctx.db
        .query("storeOrders")
        .withIndex("by_organization_status", (q) =>
          q.eq("organizationId", branchOrganizationId).eq("status", status),
        )
        .order("desc")
        .take(limit)
      for (const order of orders) {
        const items = await listOrderItems(ctx, order._id)
        rows.push({
          order,
          items,
        })
      }
    }

    return rows.sort((a, b) => b.order.createdAt - a.order.createdAt).slice(0, limit)
  },
})
