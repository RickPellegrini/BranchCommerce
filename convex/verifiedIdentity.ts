import { v } from "convex/values"
import { internal } from "./_generated/api"
import { action, internalMutation, internalQuery, type ActionCtx } from "./_generated/server"
import type { UserIdentity } from "convex/server"

// Clerk session tokens and the Convex template can contain different claims.
// Never accept a user ID, address or verification flag from the browser.
export function supportsLookup(identity: UserIdentity) {
  const expected = process.env.CLERK_JWT_ISSUER_DOMAIN?.replace(/\/$/, "")
  return (
    !!expected &&
    identity.issuer.replace(/\/$/, "") === expected &&
    identity.emailVerified !== false &&
    /^user_[a-zA-Z0-9]+$/.test(identity.subject)
  )
}
function normalize(email?: string) {
  return email?.trim().toLowerCase()
}

export const fresh = internalQuery({
  args: {},
  handler: async (ctx) => {
    const id = await ctx.auth.getUserIdentity()
    if (!id || !supportsLookup(id)) return false
    const existing = await ctx.db
      .query("verifiedAddresses")
      .withIndex("by_user", (q) => q.eq("authUserId", id.tokenIdentifier))
      .unique()
    return (
      !!existing &&
      existing.until > Date.now() + 45000 &&
      (!id.email || normalize(id.email) === existing.email)
    )
  },
})
export const remember = internalMutation({
  args: { email: v.string(), subject: v.string(), started: v.number() },
  handler: async (ctx, { email, subject, started }) => {
    const id = await ctx.auth.getUserIdentity()
    if (
      !id ||
      !supportsLookup(id) ||
      id.subject !== subject ||
      (id.email && normalize(id.email) !== email) ||
      Date.now() - started > 10000
    )
      return false
    const authUserId = id.tokenIdentifier
    const prev = await ctx.db
      .query("verifiedAddresses")
      .withIndex("by_user", (q) => q.eq("authUserId", authUserId))
      .unique()
    if (prev && prev.checkedAt > started) return prev.email === email
    const data = { authUserId, email, checkedAt: started, until: started + 90000 }
    const row = prev ? prev._id : await ctx.db.insert("verifiedAddresses", data)
    if (prev) await ctx.db.patch(row, data)
    await ctx.scheduler.runAt(data.until, internal.verifiedIdentity.forget, { row })
    return true
  },
})
export const invalidate = internalMutation({
  args: { started: v.number() },
  handler: async (ctx, { started }) => {
    const id = await ctx.auth.getUserIdentity()
    if (!id || !supportsLookup(id)) return
    const existing = await ctx.db
      .query("verifiedAddresses")
      .withIndex("by_user", (q) => q.eq("authUserId", id.tokenIdentifier))
      .unique()
    if (existing && existing.checkedAt < started) await ctx.db.delete(existing._id)
  },
})
export const forget = internalMutation({
  args: { row: v.id("verifiedAddresses") },
  handler: async (ctx, { row }) => {
    const value = await ctx.db.get(row)
    if (value && value.until <= Date.now()) await ctx.db.delete(row)
  },
})
type ClerkUser = {
  id?: string
  banned?: boolean
  locked?: boolean
  primary_email_address_id?: string
  email_addresses?: Array<{
    id: string
    email_address?: string
    verification?: { status?: string }
  }>
}
export async function confirmPrimary(ctx: ActionCtx): Promise<boolean> {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) return false
  if (identity.emailVerified === true && identity.email?.trim()) return true
  const secret = process.env.CLERK_SECRET_KEY
  if (!secret || !supportsLookup(identity)) {
    console.warn("[primary-check]", !secret ? "configuration" : "claims")
    return false
  }
  try {
    if (await ctx.runQuery(internal.verifiedIdentity.fresh, {})) return true
    const started = Date.now()
    let confirmed = false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6500)
    try {
      const result = await fetch("https://api.clerk.com/v1/users/" + identity.subject, {
        headers: { Authorization: "Bearer " + secret },
        redirect: "error",
        signal: controller.signal,
      })
      if (!result.ok) {
        console.warn("[primary-check]", "clerk", result.status)
        return false
      }
      const user = (await result.json()) as ClerkUser
      if (
        user.id !== identity.subject ||
        user.banned ||
        user.locked ||
        !user.primary_email_address_id
      )
        return false
      const primary = user.email_addresses?.find((e) => e.id === user.primary_email_address_id)
      const email = normalize(primary?.email_address)
      if (
        primary?.verification?.status !== "verified" ||
        !email ||
        !email.includes("@") ||
        email.length > 254 ||
        (identity.email && normalize(identity.email) !== email)
      )
        return false
      confirmed = await ctx.runMutation(internal.verifiedIdentity.remember, {
        email,
        subject: identity.subject,
        started,
      })
      return confirmed
    } finally {
      clearTimeout(timer)
      if (!confirmed) await ctx.runMutation(internal.verifiedIdentity.invalidate, { started })
    }
  } catch {
    console.warn("[primary-check]", "unavailable")
    return false
  }
}
export const confirm = action({
  args: {},
  returns: v.boolean(),
  handler: async (ctx): Promise<boolean> => confirmPrimary(ctx),
})
