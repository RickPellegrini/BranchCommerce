import { notFound } from "next/navigation"
import { Workspace } from "@/components/workspace/workspace"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

export const metadata = { title: "Minha assinatura" }

export default async function SubscriptionPage() {
  if (process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED !== "true") notFound()
  await requireAuthenticatedAppUserIdOrRedirect("/sign-in?redirect_url=/assinatura")
  return <Workspace module="home" subscriptionPage />
}
