import { createHash } from "node:crypto"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { privateHeaders, fileDisposition } from "@/lib/administrativo/private-files"
import { getStoreServerKey } from "@/lib/store/server-key"

export async function GET(request: Request) {
  const fail = (status: number) => new Response(null, { status, headers: privateHeaders })
  const params = new URL(request.url).searchParams
  const organizationId = params.get("organizationId"),
    invoiceId = params.get("invoiceId"),
    kind = params.get("kind")
  if (
    !organizationId ||
    !invoiceId ||
    organizationId.length > 128 ||
    invoiceId.length > 128 ||
    params.size !== 3 ||
    (kind !== "invoice" && kind !== "cancel")
  )
    return fail(400)
  try {
    const client = await getConvexHttpClient({ requireAuth: true })
    const file = await client.mutation(api.fiscal.download, {
      organizationId: organizationId as Id<"organizations">,
      invoiceId: invoiceId as Id<"fiscalInvoices">,
      kind,
      serverKey: getStoreServerKey(),
    })
    if (!file) return fail(404)
    if (createHash("sha256").update(new Uint8Array(file.bytes)).digest("hex") !== file.hash)
      return fail(409)
    return new Response(file.bytes, {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/octet-stream",
        "Content-Disposition": fileDisposition(file.name),
      },
    })
  } catch {
    return fail(403)
  }
}
