import { PlatformShell } from "@/components/organizations/platform-shell"
import { notFound } from "next/navigation"
import { PlatformBilling } from "@/components/billing/platform-billing"
import { requirePlatformOwner } from "../require-platform-owner"

export const metadata = { title: "Assinaturas da plataforma" }

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ empresa?: string | string[]; secao?: string | string[] }>
}) {
  if (process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED !== "true") notFound()
  await requirePlatformOwner("/admin/assinaturas")
  const { empresa, secao } = await searchParams
  const company =
    empresa === undefined
      ? undefined
      : typeof empresa === "string" && empresa.length < 128
        ? empresa
        : ""
  const section =
    company === undefined && (secao === "cupons" || secao === "mentorias") ? secao : undefined
  return (
    <PlatformShell>
      <PlatformBilling companyId={company} section={section} />
    </PlatformShell>
  )
}
