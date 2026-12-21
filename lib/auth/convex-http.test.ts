import { describe, expect, it, vi } from "vitest"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))

import { getClerkConvexToken } from "./convex-http"

type Session = Parameters<typeof getClerkConvexToken>[0]

describe("Clerk Convex token selection", () => {
  it("uses the session JWT when the Convex integration sets the audience", async () => {
    const getToken = vi.fn().mockResolvedValue("session")
    const session = { sessionClaims: { aud: "convex" }, getToken } as unknown as Session
    expect(await getClerkConvexToken(session)).toBe("session")
    expect(getToken).toHaveBeenCalledWith()
  })

  it("keeps legacy named templates working", async () => {
    const getToken = vi.fn().mockResolvedValue("template")
    const session = { sessionClaims: {}, getToken } as unknown as Session
    expect(await getClerkConvexToken(session)).toBe("template")
    expect(getToken).toHaveBeenCalledWith({ template: "convex" })
  })
})
