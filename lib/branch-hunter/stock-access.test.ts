import { expect, it, vi } from "vitest"
const lookup = vi.hoisted(() => vi.fn())
vi.mock("@clerk/nextjs/server", () => ({ currentUser: lookup }))
vi.mock("@/convex/tenant", () => ({
  eligiblePlatformOwner: (account: { emailVerified: boolean; email?: string }) =>
    account.emailVerified && account.email === "owner@example.org",
}))
const membership = { authUserId: "auth|signed-in-user", clerkUserId: "signed-in-user" }
import { canCheckPurchaseLimits } from "./stock-access"

const primaryEmailAddress = {
  emailAddress: "owner@example.org",
  verification: { status: "verified" },
}
const owner = { id: "signed-in-user", primaryEmailAddress }
it("restricts the pilot to the authenticated and verified owner", async () => {
  lookup.mockResolvedValueOnce(owner)
  expect(await canCheckPurchaseLimits(owner.id, membership)).toBe(true)
})
it.each([
  null,
  { ...owner, id: "other-user" },
  { ...owner, primaryEmailAddress: null },
  {
    ...owner,
    primaryEmailAddress: { ...primaryEmailAddress, verification: { status: "unverified" } },
  },
  {
    ...owner,
    primaryEmailAddress: { ...primaryEmailAddress, emailAddress: "admin@example.org" },
  },
])("rejects an unverified or different principal", async (principal) => {
  lookup.mockResolvedValueOnce(principal)
  expect(await canCheckPurchaseLimits(owner.id, membership)).toBe(false)
})
it("keeps the pilot off if identity verification fails", async () => {
  lookup.mockRejectedValueOnce(new Error("identity unavailable"))
  const unavailable = vi.fn()
  expect(await canCheckPurchaseLimits(owner.id, membership, unavailable)).toBe(false)
  expect(unavailable).toHaveBeenCalledOnce()
})
it("resolves only the verified primary email when the SDK returns the ID and list", async () => {
  const emailAddresses = [
    { id: "a", ...primaryEmailAddress },
    { id: "b", ...primaryEmailAddress, emailAddress: "other@example.org" },
  ]
  for (const primaryEmailAddressId of ["a", "b", "unknown"]) {
    lookup.mockResolvedValueOnce({ id: owner.id, primaryEmailAddressId, emailAddresses })
    expect(await canCheckPurchaseLimits(owner.id, membership)).toBe(primaryEmailAddressId === "a")
  }
})

it("rejects a mismatched membership before the identity check", async () => {
  lookup.mockClear()
  expect(await canCheckPurchaseLimits("other-user", membership)).toBe(false)
  expect(lookup).not.toHaveBeenCalled()
})

it("will not silently downgrade the download on an empty account lookup", async () => {
  lookup.mockResolvedValueOnce(null)
  const unavailable = vi.fn()
  expect(await canCheckPurchaseLimits(owner.id, membership, unavailable)).toBe(false)
  expect(unavailable).toHaveBeenCalledOnce()
})
