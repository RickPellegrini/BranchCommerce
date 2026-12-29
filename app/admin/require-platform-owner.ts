import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

import { currentUser } from "@clerk/nextjs/server"
import { notFound } from "next/navigation"

export function isVerifiedPlatformOwner(user: Awaited<ReturnType<typeof currentUser>>) {
  const primary = user?.primaryEmailAddress
  return (
    primary?.verification?.status === "verified" &&
    primary.emailAddress.trim().toLowerCase() === "ricardo@branchcommercehub.com"
  )
}

export async function requirePlatformOwner(
  path: "/admin/assinaturas" | "/admin/organizacoes" | "/admin/simulador",
) {
  await requireAuthenticatedAppUserIdOrRedirect(`/sign-in?redirect_url=${path}`)
  if (!isVerifiedPlatformOwner(await currentUser())) notFound()
}
