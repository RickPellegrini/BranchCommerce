import type { Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"

export const organizationRoles = [
  "owner",
  "admin",
  "finance",
  "stock",
  "operator",
  "viewer",
] as const
export type OrganizationRole = (typeof organizationRoles)[number]

export type OrganizationPermission =
  | "finance:manage"
  | "stock:manage"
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
  name: string | undefined
}

function normalizeEmail(value?: string) {
  return value?.trim().toLowerCase()
}

const rolePermissions: Record<OrganizationRole, ReadonlySet<OrganizationPermission>> = {
  owner: new Set([
    "finance:manage",
    "stock:manage",
    "integrations:manage",
    "documents:manage",
    "reports:view",
    "store:manage",
    "members:manage",
  ]),
  admin: new Set([
    "finance:manage",
    "stock:manage",
    "integrations:manage",
    "documents:manage",
    "reports:view",
    "store:manage",
    "members:manage",
  ]),
  finance: new Set(["finance:manage", "reports:view"]),
  stock: new Set(["stock:manage", "reports:view"]),
  operator: new Set(["stock:manage"]),
  viewer: new Set(["reports:view"]),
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
    name: identity.name,
  }
}

function csvSet(value?: string) {
  return new Set(
    (value ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  )
}

export function isPlatformAdminUser(user: Pick<AuthenticatedUser, "authUserId" | "email">) {
  const authUserIds = csvSet(process.env.PLATFORM_ADMIN_AUTH_USER_IDS)
  const emails = csvSet(process.env.PLATFORM_ADMIN_EMAILS ?? process.env.ADMIN_EMAILS)

  return (
    authUserIds.has(user.authUserId.toLowerCase()) ||
    (user.email ? emails.has(user.email.toLowerCase()) : false)
  )
}

export async function requirePlatformAdmin(ctx: Pick<TenantCtx, "auth">) {
  const user = await requireAuthenticatedUser(ctx)
  if (isPlatformAdminUser(user)) {
    return user
  }

  throw new Error("Usuario sem acesso de plataforma.")
}

export async function requireActiveOrg(
  ctx: TenantCtx,
  organizationId?: Id<"organizations">,
): Promise<ActiveOrg> {
  const user = await requireAuthenticatedUser(ctx)
  let membership = null
  const normalizedEmail = normalizeEmail(user.email)

  if (organizationId) {
    membership = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", organizationId).eq("authUserId", user.authUserId),
      )
      .unique()

    if (!membership && normalizedEmail) {
      membership = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization_and_normalized_email", (q) =>
          q.eq("organizationId", organizationId).eq("normalizedEmail", normalizedEmail),
        )
        .first()
    }
  } else {
    const preference = await ctx.db
      .query("userOrganizationPreferences")
      .withIndex("by_auth_user", (q) => q.eq("authUserId", user.authUserId))
      .first()

    if (preference) {
      membership = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization_and_auth_user", (q) =>
          q.eq("organizationId", preference.activeOrganizationId).eq("authUserId", user.authUserId),
        )
        .unique()
    }

    if (!membership || membership.status !== "active") {
      membership = await ctx.db
        .query("organizationMembers")
        .withIndex("by_auth_user_status", (q) =>
          q.eq("authUserId", user.authUserId).eq("status", "active"),
        )
        .first()
    }

    if ((!membership || membership.status !== "active") && user.clerkUserId) {
      membership = await ctx.db
        .query("organizationMembers")
        .withIndex("by_clerk_user_status", (q) =>
          q.eq("clerkUserId", user.clerkUserId).eq("status", "active"),
        )
        .first()
    }

    if ((!membership || membership.status !== "active") && normalizedEmail) {
      membership = await ctx.db
        .query("organizationMembers")
        .withIndex("by_normalized_email_status", (q) =>
          q.eq("normalizedEmail", normalizedEmail).eq("status", "active"),
        )
        .first()
    }
  }

  if (!membership || membership.status !== "active") {
    throw new Error("Usuario sem acesso a organizacao.")
  }

  const organization = await ctx.db.get(membership.organizationId)
  if (!organization || organization.status !== "active") {
    throw new Error("Organizacao indisponivel.")
  }

  return {
    organizationId: membership.organizationId,
    authUserId: user.authUserId,
    clerkUserId: user.clerkUserId,
    role: membership.role,
  }
}

export async function requireOrgPermission(
  ctx: TenantCtx,
  permission: OrganizationPermission,
  organizationId?: Id<"organizations">,
) {
  const activeOrg = await requireActiveOrg(ctx, organizationId)
  if (!rolePermissions[activeOrg.role].has(permission)) {
    throw new Error("Usuario sem permissao para esta operacao.")
  }
  return activeOrg
}
