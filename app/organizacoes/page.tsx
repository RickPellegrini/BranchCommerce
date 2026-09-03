import { OrganizationUsersPage } from "@/components/organizations/organization-users-page"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

export default async function OrganizationsPage() {
  await requireAuthenticatedAppUserIdOrRedirect("/sign-in?redirect_url=/organizacoes")
  return <OrganizationUsersPage />
}
