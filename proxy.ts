import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server"
import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"

const isPublicRoute = createRouteMatcher([
  "/",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/privacidade(.*)",
  "/excluir-conta(.*)",
  "/loja(.*)",
  "/mobile-auth(.*)",
  "/api/mobile/auth(.*)",
  "/.well-known/assetlinks.json",
  "/.well-known/apple-app-site-association",
  "/api/ml/notifications(.*)",
  "/api/mp/notifications(.*)",
  "/api/mp/connect(.*)",
  "/api/mp/callback(.*)",
  "/api/store/(.*)",
  "/api/branch-hunter/(.*)",
])

const DEFAULT_STORE_HOSTS = ["loja.branchcommercehub.com"]
const STORE_HOST_PASSTHROUGH_PREFIXES = ["/sign-in", "/sign-up"]

function getStoreHosts() {
  const envHosts = (process.env.STORE_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)

  return new Set([...DEFAULT_STORE_HOSTS, ...envHosts])
}

export default clerkMiddleware(async (auth, req: NextRequest) => {
  const host = req.headers.get("host")?.split(":")[0]?.toLowerCase()
  const isStoreHost = Boolean(host && getStoreHosts().has(host))
  const shouldBypassStoreRewrite = STORE_HOST_PASSTHROUGH_PREFIXES.some(
    (prefix) => req.nextUrl.pathname === prefix || req.nextUrl.pathname.startsWith(`${prefix}/`),
  )

  if (isStoreHost && !shouldBypassStoreRewrite && !req.nextUrl.pathname.startsWith("/api/")) {
    const url = req.nextUrl.clone()
    if (!url.pathname.startsWith("/loja")) {
      url.pathname = url.pathname === "/" ? "/loja" : `/loja${url.pathname}`
    }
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

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|apk|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
}
