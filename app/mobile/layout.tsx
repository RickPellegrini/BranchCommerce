import { MobileAppShell } from "@/components/mobile/mobile-app-shell"
import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

export const dynamic = "force-dynamic"

export default async function MobileLayout({ children }: { children: React.ReactNode }) {
  await requireAuthenticatedAppUserIdOrRedirect("/sign-in?redirect_url=/mobile")
  return <MobileAppShell>{children}</MobileAppShell>
}
