import { redirect } from "next/navigation"
import { routes } from "@/lib/tenant/navigation"

export default function Page() {
  redirect(routes.automation)
}
