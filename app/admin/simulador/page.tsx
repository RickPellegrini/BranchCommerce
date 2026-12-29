import { notFound } from "next/navigation"
import { requirePlatformOwner } from "../require-platform-owner"
import { PracticeGate } from "@/components/billing/practice"

export const metadata = {
  title: "Simulador de onboarding",
  robots: { index: false, follow: false },
}

export default async function PracticePage() {
  if (process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED !== "true") notFound()
  await requirePlatformOwner("/admin/simulador")
  return <PracticeGate />
}
