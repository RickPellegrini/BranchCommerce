import { redirect } from "next/navigation"
import { Workspace } from "@/components/workspace/workspace"
import type { AdminDocumentCategory } from "@/lib/administrativo/documents"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

export type ModuleKey =
  | "home"
  | "finance"
  | "mercadolivre"
  | "branchhunter"
  | "administrative"
  | "calculator"
  | "connections"
  | "stock"

export async function AuthenticatedModulePage({
  module,
  administrativeCategory,
}: {
  module: ModuleKey
  administrativeCategory?: AdminDocumentCategory
}) {
  await requireAuthenticatedAppUserIdOrRedirect()
  if (module === "stock") redirect("/dashboard")
  if (module === "connections") redirect("/mercado-livre")
  return <Workspace module={module} administrativeCategory={administrativeCategory} />
}
