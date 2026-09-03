import { redirect } from "next/navigation"

import { requireAuthenticatedAppUserIdOrRedirect } from "@/lib/auth/server"

export default async function Home() {
  await requireAuthenticatedAppUserIdOrRedirect()
  redirect("/dashboard")
}
