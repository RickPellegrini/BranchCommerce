import { notFound } from "next/navigation"
import { PlatformBilling } from "@/components/billing/platform-billing"
import { requirePlatformOwner } from "../require-platform-owner"

export const metadata = { title: "Assinaturas da plataforma" }

export default async function BillingPage() {
  if (process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED !== "true") notFound()
  await requirePlatformOwner("/admin/assinaturas")
  return <PlatformBilling />
}
