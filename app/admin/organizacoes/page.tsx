import { PlatformOrganizationsPage } from "@/components/organizations/platform-organizations-page"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

export default async function AdminOrganizationsPage() {
  await requireAuthenticatedAppUserIdOrRedirect("/sign-in?redirect_url=/admin/organizacoes")
  return <PlatformOrganizationsPage />
}
