import { PlatformOrganizationsPage } from "@/components/organizations/platform-organizations-page"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

import { currentUser } from "@clerk/nextjs/server"
import { notFound } from "next/navigation"

export default async function AdminOrganizationsPage() {
  await requireAuthenticatedAppUserIdOrRedirect("/sign-in?redirect_url=/admin/organizacoes")
  const user = await currentUser()
  const primary = user?.primaryEmailAddress
  if (
    primary?.verification?.status !== "verified" ||
    primary.emailAddress.trim().toLowerCase() !== "ricardo@branchcommercehub.com"
  )
    notFound()
  return <PlatformOrganizationsPage />
}
