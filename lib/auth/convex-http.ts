import { auth } from "@clerk/nextjs/server"
import { ConvexHttpClient } from "convex/browser"

type ConvexHttpClientOptions = {
  requireAuth?: boolean
}

export async function getClerkConvexToken(session: Awaited<ReturnType<typeof auth>>) {
  // Match ConvexProviderWithClerk: the current integration uses the session JWT,
  // while older Clerk instances use a named JWT template.
  return session.sessionClaims?.aud === "convex"
    ? session.getToken()
    : session.getToken({ template: "convex" })
}

export async function getConvexHttpClient(options: ConvexHttpClientOptions = {}) {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!convexUrl) throw new Error("NEXT_PUBLIC_CONVEX_URL nao definido.")

  const client = new ConvexHttpClient(convexUrl)
  let token: string | null = null

  try {
    token = await getClerkConvexToken(await auth())
  } catch (error) {
    if (options.requireAuth) {
      throw error
    }
  }

  if (!token && options.requireAuth) {
    throw new Error("Token Convex da sessao nao disponivel.")
  }

  if (token) client.setAuth(token)
  return client
}
