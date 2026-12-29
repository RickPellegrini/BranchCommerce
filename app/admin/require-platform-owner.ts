import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

import { currentUser } from "@clerk/nextjs/server"
import { notFound } from "next/navigation"

export async function requirePlatformOwner(
  path: "/admin/assinaturas" | "/admin/organizacoes" | "/admin/simulador",
) {
  await requireAuthenticatedAppUserIdOrRedirect(`/sign-in?redirect_url=${path}`)
  const user = await currentUser()
  const primary = user?.primaryEmailAddress
  if (
    primary?.verification?.status !== "verified" ||
    primary.emailAddress.trim().toLowerCase() !== "ricardo@branchcommercehub.com"
  )
    notFound()
}
