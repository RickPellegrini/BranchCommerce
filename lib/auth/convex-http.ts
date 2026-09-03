import { auth } from "@clerk/nextjs/server"
import { ConvexHttpClient } from "convex/browser"

type ConvexHttpClientOptions = {
  requireAuth?: boolean
}

export async function getConvexHttpClient(options: ConvexHttpClientOptions = {}) {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!convexUrl) throw new Error("NEXT_PUBLIC_CONVEX_URL nao definido.")

  const client = new ConvexHttpClient(convexUrl)
  let token: string | null = null

  try {
    const { getToken } = await auth()
    token = await getToken({ template: "convex" })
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
