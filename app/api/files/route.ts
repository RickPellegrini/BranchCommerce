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
