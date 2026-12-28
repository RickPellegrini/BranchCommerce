import { createHash } from "node:crypto"
import { zipSync } from "fflate"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { privateHeaders, fileDisposition } from "@/lib/administrativo/private-files"
import { getStoreServerKey } from "@/lib/store/server-key"
export const maxDuration = 60

export async function GET(request: Request) {
  const fail = (message: string, status: number) =>
    Response.json({ message }, { status, headers: privateHeaders })
  const params = new URL(request.url).searchParams
  const organization = params.get("organizationId"),
    month = params.get("month")
  if (
    params.size !== 2 ||
    !organization ||
    organization.length > 128 ||
    !month ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
  )
    return fail("Selecione uma empresa e um mês válido.", 400)
  const organizationId = organization as Id<"organizations">
  const tooBig = () =>
    fail("Este mês excede o limite da exportação. Baixe os XMLs individualmente.", 413)
  try {
    const client = await getConvexHttpClient({ requireAuth: true })
    const files: Record<string, Uint8Array> = {}
    let size = 0,
      requests = 0
    let revision: number | undefined
    for (const events of [false, true]) {
      let cursor: string | null = null
      do {
        if (++requests > 60) return tooBig()
        request.signal.throwIfAborted()
        const data: {
          revision: number
          next: string | null
          files: Array<{ bytes: ArrayBuffer; name: string; hash: string }>
        } = await client.mutation(api.fiscal.exportPage, {
          organizationId,
          month,
          serverKey: getStoreServerKey(),
          events,
          revision,
          cursor,
        })
        revision = data.revision
        for (const file of data.files) {
          size += file.bytes.byteLength
          if (size > 16 * 1024 * 1024) return tooBig()
          const bytes = new Uint8Array(file.bytes)
          if (
            !/^NFe-\d+-\d+(-cancelamento)?\.xml$/.test(file.name) ||
            files[file.name] ||
            createHash("sha256").update(bytes).digest("hex") !== file.hash
          )
            throw new Error("Exportação incompleta")
          files[file.name] = bytes
        }
        cursor = data.next
      } while (cursor)
    }
    if (!Object.keys(files).length)
      return fail("Nenhuma nota ou cancelamento encontrado nesse mês.", 404)
    const archive = zipSync(files, { level: 5 })
    if (archive.byteLength > 4 * 1024 * 1024) return tooBig()
    return new Response(new Uint8Array(archive), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/zip",
        "Content-Disposition": fileDisposition("NF-e-" + month + ".zip"),
      },
    })
  } catch {
    return fail(
      "Não foi possível gerar o pacote completo. Confira o acesso e tente novamente.",
      409,
    )
  }
}
