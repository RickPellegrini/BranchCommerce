import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server"
import type { NextRequest, NextFetchEvent } from "next/server"
import { NextResponse } from "next/server"

const isPublicRoute = createRouteMatcher([
  "/",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/privacidade(.*)",
  "/excluir-conta(.*)",
  "/loja(.*)",
  "/api/ml/notifications(.*)",
  "/api/mp/notifications(.*)",
  "/api/mp/connect(.*)",
  "/api/mp/callback(.*)",
  "/api/store/(.*)",
  "/api/branch-hunter/(.*)",
])

const DEFAULT_STORE_HOSTS = ["loja.branchcommercehub.com"]
const SHARED_STORE_PATHS = [
  "/sign-in",
  "/sign-up",
  "/privacidade",
  "/excluir-conta",
  "/api",
  "/loja",
]

function getStoreHosts() {
  const envHosts = (process.env.STORE_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)

  return new Set([...DEFAULT_STORE_HOSTS, ...envHosts])
}

const withSession = clerkMiddleware(async (auth, req: NextRequest) => {
  const host = req.headers.get("host")?.split(":")[0]?.toLowerCase()
  const isStoreHost = Boolean(host && getStoreHosts().has(host))
  const path = req.nextUrl.pathname
  if (
    isStoreHost &&
    !SHARED_STORE_PATHS.some((prefix) => path === prefix || path.startsWith(prefix + "/"))
  ) {
    const url = req.nextUrl.clone()
    // Clerk usa /dashboard quando não há um destino de retorno explícito.
    if (path === "/dashboard") {
      url.pathname = "/loja/minha-conta"
      return NextResponse.redirect(url)
    }
    url.pathname = path === "/" ? "/loja" : `/loja${path}`
    return NextResponse.rewrite(url)
  }

  if (!isPublicRoute(req)) {
    if (req.nextUrl.pathname.startsWith("/api/")) {
      await auth.protect()
      return
    }

    const signInUrl = new URL("/sign-in", req.url)
    signInUrl.searchParams.set("redirect_url", `${req.nextUrl.pathname}${req.nextUrl.search}`)
    await auth.protect({ unauthenticatedUrl: signInUrl.toString() })
  }
})

export default function proxy(req: NextRequest, event: NextFetchEvent) {
  // A public empty HEAD probe must never invoke the document handler or the identity provider.
  if (req.method === "HEAD" && req.nextUrl.pathname === "/api/files" && !req.nextUrl.search)
    return NextResponse.next()
  return withSession(req, event)
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|apk|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
}
