import { PlatformOrganizationsPage } from "@/components/organizations/platform-organizations-page"
import { requirePlatformOwner } from "../require-platform-owner"

export default async function AdminOrganizationsPage() {
  await requirePlatformOwner("/admin/organizacoes")
  return <PlatformOrganizationsPage />
}
