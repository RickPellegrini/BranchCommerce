import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { supportsLookup } from "./verifiedIdentity"
import { billingAccess } from "./billingAccess"
import { allowedPage } from "../lib/tenant/navigation"

export const organizationRoles = [
  "owner",
  "admin",
  "finance",
  "stock",
  "purchasing",
  "operator",
  "viewer",
] as const
export type OrganizationRole = (typeof organizationRoles)[number]

export type OrganizationPermission =
  | "finance:manage"
  | "marketplace:view"
  | "documents:view"
  | "stock:manage"
  | "purchases:manage"
  | "integrations:manage"
  | "documents:manage"
  | "reports:view"
  | "store:manage"
  | "members:manage"

type TenantCtx = QueryCtx | MutationCtx

type AuthenticatedUser = {
  authUserId: string
  clerkUserId: string
  email: string | undefined
  emailVerified: boolean
  name: string | undefined
}

const rolePermissions: Record<OrganizationRole, ReadonlySet<OrganizationPermission>> = {
  owner: new Set([
    "finance:manage",
    "marketplace:view",
    "documents:view",
    "stock:manage",
    "purchases:manage",
    "integrations:manage",
    "documents:manage",
    "reports:view",
    "store:manage",
    "members:manage",
  ]),
  admin: new Set([
    "finance:manage",
    "marketplace:view",
    "documents:view",
    "stock:manage",
    "purchases:manage",
    "integrations:manage",
    "documents:manage",
    "reports:view",
    "store:manage",
    "members:manage",
  ]),
  finance: new Set([
    "finance:manage",
    "reports:view",
    "marketplace:view",
    "documents:view",
    "documents:manage",
  ]),
  stock: new Set(["stock:manage"]),
  purchasing: new Set(["purchases:manage"]),
  operator: new Set(["marketplace:view"]),
  viewer: new Set(["marketplace:view"]),
}

export type ActiveOrg = {
  organizationId: Id<"organizations">
  authUserId: string
  clerkUserId: string
  role: OrganizationRole
}

export async function requireAuthenticatedUser(ctx: Pick<TenantCtx, "auth">) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) {
    throw new Error("Usuario nao autenticado.")
  }

  return {
    authUserId: identity.tokenIdentifier,
    clerkUserId: identity.subject,
    email: identity.email,
    emailVerified: identity.emailVerified === true,
    name: identity.name,
  }
}

export async function requireEmailContext(ctx: TenantCtx): Promise<AuthenticatedUser> {
  const user = await requireAuthenticatedUser(ctx)
  if (user.emailVerified && user.email) return user
  const id = await ctx.auth.getUserIdentity()
  if (!id || !supportsLookup(id)) return user
  const proof = await ctx.db
    .query("verifiedAddresses")
    .withIndex("by_user", (q) => q.eq("authUserId", user.authUserId))
    .unique()
  if (
    !proof ||
    proof.until <= Date.now() ||
    (user.email && user.email.trim().toLowerCase() !== proof.email)
  )
    return user
  return { ...user, email: proof.email, emailVerified: true }
}

export function eligiblePlatformOwner(user: AuthenticatedUser) {
  return user.emailVerified && user.email?.trim().toLowerCase() === "ricardo@branchcommercehub.com"
}
export async function isPlatformAdminUser(ctx: TenantCtx, user: AuthenticatedUser) {
  if (!eligiblePlatformOwner(user)) return false
  const bound = await ctx.db.query("platformOwner").unique()
  return bound?.authUserId === user.authUserId
}

export async function requirePlatformAdmin(ctx: TenantCtx) {
  const user = await requireEmailContext(ctx)
  if (await isPlatformAdminUser(ctx, user)) return user
  throw new Error("Usuario sem acesso de plataforma.")
}

/** Never infer membership from an email address or an unscoped Clerk subject. */
export async function findActiveMembership(
  ctx: TenantCtx,
  authUserId: string,
  organizationId?: Id<"organizations">,
): Promise<{ organization: Doc<"organizations">; membership: Doc<"organizationMembers"> } | null> {
  const preference = organizationId
    ? null
    : await ctx.db
        .query("userOrganizationPreferences")
        .withIndex("by_auth_user", (q) => q.eq("authUserId", authUserId))
        .unique()
  const selectedId = organizationId ?? preference?.activeOrganizationId
  if (selectedId) {
    const membership = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", selectedId).eq("authUserId", authUserId),
      )
      .unique()
    if (!membership || membership.status !== "active") return null
    const organization = await ctx.db.get(selectedId)
    return organization?.status === "active" ? { organization, membership } : null
  }

  // Users without a selection must explicitly select when they have multiple memberships.
  const memberships = await ctx.db
    .query("organizationMembers")
    .withIndex("by_auth_user_status", (q) => q.eq("authUserId", authUserId).eq("status", "active"))
    .take(2)
  if (memberships.length !== 1) return null
  const membership = memberships[0]
  const organization = await ctx.db.get(membership.organizationId)
  return organization?.status === "active" ? { organization, membership } : null
}

export async function requireActiveOrg(
  ctx: TenantCtx,
  organizationId?: Id<"organizations">,
  feature: "gestao" | "hunter" = "gestao",
): Promise<ActiveOrg> {
  const user = await requireAuthenticatedUser(ctx)
  // A client-supplied ID is a guard against stale tabs, never a company selector.
  // Background jobs that check another actor's membership use findActiveMembership directly.
  const current = await findActiveMembership(ctx, user.authUserId)
  if (!current || (organizationId !== undefined && current.organization._id !== organizationId))
    throw new Error("Usuario sem acesso a organizacao.")
  // The server chooses the feature. A valid role alone never grants a paid module.
  const access = await billingAccess(ctx, current.organization._id)
  if (!access[feature]) throw new Error("O plano da empresa não inclui este recurso.")
  // Dashboard roles can share quotes while Gestão is active. On Hunter alone
  // even a direct query for the current Flex rate requires an extension role.
  if (
    feature === "hunter" &&
    !access.gestao &&
    !allowedPage(current.membership.role, "branchhunter")
  )
    throw new Error("Usuario sem permissao para esta operacao.")
  return {
    organizationId: current.organization._id,
    authUserId: user.authUserId,
    clerkUserId: user.clerkUserId,
    role: current.membership.role,
  }
}

export function hasOrgPermission(role: OrganizationRole, permission: OrganizationPermission) {
  return rolePermissions[role].has(permission)
}

export async function requireOrgPermission(
  ctx: TenantCtx,
  permission: OrganizationPermission,
  organizationId?: Id<"organizations">,
  feature: "gestao" | "hunter" = "gestao",
) {
  const activeOrg = await requireActiveOrg(ctx, organizationId, feature)
  if (!hasOrgPermission(activeOrg.role, permission)) {
    throw new Error("Usuario sem permissao para esta operacao.")
  }
  return activeOrg
}
