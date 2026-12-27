import { opsMetadata, maxOpsBytes } from "@/lib/administrativo/ops-files"
import { auth } from "@clerk/nextjs/server"
import {
  privateFileUrl,
  privateHeaders,
  readPrivateFileRequest,
} from "@/lib/administrativo/private-files"
import { getClerkConvexToken } from "@/lib/auth/convex-http"

function convexSite() {
  const cloud = new URL(process.env.NEXT_PUBLIC_CONVEX_URL ?? "")
  if (cloud.protocol === "https:" && cloud.hostname.endsWith(".convex.cloud")) {
    return "https://" + cloud.hostname.replace(/\.convex\.cloud$/, ".convex.site")
  }
  if (
    process.env.NODE_ENV !== "production" &&
    cloud.protocol === "http:" &&
    ["localhost:3210", "127.0.0.1:3210"].includes(cloud.host)
  ) {
    return "http://" + cloud.hostname + ":3211"
  }
  throw new Error("Configuração de arquivos indisponível.")
}

// Check only the route and the destination configuration, never a document.
export function HEAD() {
  try {
    convexSite()
    return new Response(null, {
      status: 204,
      headers: { ...privateHeaders, "X-Branch-Files": "1" },
    })
  } catch {
    return new Response(null, { status: 503, headers: privateHeaders })
  }
}

export async function GET(request: Request) {
  const deny = (status: number) => new Response(null, { status, headers: privateHeaders })
  try {
    const session = await auth()
    if (!session.userId) return deny(401)
    const args = readPrivateFileRequest(request)
    if (!args) return deny(400)
    const token = await getClerkConvexToken(session)
    if (!token) return deny(401)
    const url = convexSite() + privateFileUrl(args.source, args.organizationId, args.id)
    const result = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
      signal: request.signal,
    })
    const disposition = result.headers.get("content-disposition")
    if (
      result.status !== 200 ||
      !result.body ||
      !disposition?.startsWith("attachment;") ||
      result.headers.get("content-type") !== "application/octet-stream"
    ) {
      await result.body?.cancel()
      return deny(result.status >= 400 && result.status < 500 ? result.status : 502)
    }
    // Keep the file streaming and forward no storage URLs, cookies or provider headers.
    return new Response(result.body, {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/octet-stream",
        "Content-Disposition": disposition,
      },
    })
  } catch {
    return deny(502)
  }
}

export async function POST(request: Request) {
  const deny = (status: number) => new Response(null, { status, headers: privateHeaders })
  try {
    const origin = request.headers.get("origin")
    if (!origin || origin !== new URL(request.url).origin) return deny(403)
    const session = await auth()
    if (!session.userId) return deny(401)
    const token = await getClerkConvexToken(session)
    if (!token) return deny(401)
    const meta = opsMetadata(request.headers)
    if (!meta) return deny(400)
    const size = Number(request.headers.get("content-length"))
    if (!Number.isSafeInteger(size) || size < 1 || size > maxOpsBytes) return deny(413)
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength !== size) return deny(400)
    const response = await fetch(convexSite() + "/api/files", {
      method: "POST",
      body: bytes,
      redirect: "error",
      cache: "no-store",
      signal: request.signal,
      headers: {
        Authorization: "Bearer " + token,
        "x-file-name": encodeURIComponent(meta.name),
        "x-file-kind": meta.kind,
        "x-file-org": meta.organizationId,
      },
    })
    if (!response.ok) return deny(response.status === 413 ? 413 : 400)
    const result = await response.json()
    if (typeof result.id !== "string") return deny(502)
    return Response.json({ id: result.id }, { headers: privateHeaders })
  } catch {
    return deny(400)
  }
}
