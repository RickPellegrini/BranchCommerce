import type { Doc, Id } from "./_generated/dataModel"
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
  | "marketplace:view"
  | "documents:view"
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
  emailVerified: boolean
  name: string | undefined
}

const rolePermissions: Record<OrganizationRole, ReadonlySet<OrganizationPermission>> = {
  owner: new Set([
    "finance:manage",
    "marketplace:view",
    "documents:view",
    "stock:manage",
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
  stock: new Set(["stock:manage", "marketplace:view"]),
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

function csvSet(value?: string) {
  return new Set(
    (value ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  )
}

export function isPlatformAdminUser(
  user: Pick<AuthenticatedUser, "authUserId" | "email" | "emailVerified">,
) {
  const authUserIds = csvSet(process.env.PLATFORM_ADMIN_AUTH_USER_IDS)
  const emails = csvSet(process.env.PLATFORM_ADMIN_EMAILS ?? process.env.ADMIN_EMAILS)

  return (
    authUserIds.has(user.authUserId.toLowerCase()) ||
    (user.emailVerified && user.email ? emails.has(user.email.toLowerCase()) : false)
  )
}

export async function requirePlatformAdmin(ctx: Pick<TenantCtx, "auth">) {
  const user = await requireAuthenticatedUser(ctx)
  if (isPlatformAdminUser(user)) {
    return user
  }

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
): Promise<ActiveOrg> {
  const user = await requireAuthenticatedUser(ctx)
  const current = await findActiveMembership(ctx, user.authUserId, organizationId)
  if (!current) throw new Error("Usuario sem acesso a organizacao.")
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
) {
  const activeOrg = await requireActiveOrg(ctx, organizationId)
  if (!hasOrgPermission(activeOrg.role, permission)) {
    throw new Error("Usuario sem permissao para esta operacao.")
  }
  return activeOrg
}
