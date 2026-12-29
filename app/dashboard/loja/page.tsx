import { currentUser } from "@clerk/nextjs/server"
import Link from "next/link"

import { isVerifiedPlatformOwner } from "@/app/admin/require-platform-owner"
import { StoreAdminPage } from "@/components/store/storefront"
import { api } from "@/convex/_generated/api"
import { isAdminEmail } from "@/lib/auth/admin"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

async function canManageStore(userId: string) {
  const user = await currentUser()
  const primary = user?.primaryEmailAddress
  if (
    user?.id !== userId ||
    primary?.verification?.status !== "verified" ||
    (!isAdminEmail(primary.emailAddress) && !isVerifiedPlatformOwner(user))
  )
    return false

  // Reuse the catalog's own store:manage guard. It checks the selected company,
  // subscription and membership independently of the verified email above.
  try {
    const client = await getConvexHttpClient({ requireAuth: true })
    await client.query(api.storeCatalog.listAdminProducts, { userId, limit: 1 })
    return true
  } catch {
    return false
  }
}

export default async function DashboardStorePage() {
  const userId = await requireAuthenticatedAppUserIdOrRedirect(
    "/sign-in?redirect_url=/dashboard/loja",
  )
  if (!(await canManageStore(userId))) {
    return (
      <main className="mx-auto w-full max-w-lg space-y-4 px-5 py-16">
        <h1 className="text-2xl font-semibold">Administração da loja</h1>
        <p>
          Não foi possível confirmar seu acesso à loja. Confira se a empresa selecionada é a Branch
          e se você tem permissão para gerenciar a loja.
        </p>
        <Link className="inline-flex font-medium underline" href="/dashboard">
          Voltar ao painel
        </Link>
      </main>
    )
  }
  return <StoreAdminPage />
}
