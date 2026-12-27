import { redirect } from "next/navigation"
import { Workspace } from "@/components/workspace/workspace"
import type { AdminDocumentCategory } from "@/lib/administrativo/documents"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

export type ModuleKey = import("@/lib/tenant/navigation").WorkspacePage

export async function AuthenticatedModulePage({
  module,
  administrativeCategory,
}: {
  module: ModuleKey
  administrativeCategory?: AdminDocumentCategory
}) {
  await requireAuthenticatedAppUserIdOrRedirect()
  if (module === "connections") redirect("/mercado-livre")
  return <Workspace module={module} administrativeCategory={administrativeCategory} />
}
