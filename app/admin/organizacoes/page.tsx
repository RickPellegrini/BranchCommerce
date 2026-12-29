import { PlatformShell } from "@/components/organizations/platform-shell"
import { PlatformOrganizationsPage } from "@/components/organizations/platform-organizations-page"
import { requirePlatformOwner } from "../require-platform-owner"

export const metadata = { title: "Empresas da plataforma", robots: { index: false, follow: false } }

export default async function AdminOrganizationsPage() {
  await requirePlatformOwner("/admin/organizacoes")
  return (
    <PlatformShell>
      <PlatformOrganizationsPage />
    </PlatformShell>
  )
}
