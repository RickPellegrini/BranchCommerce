import { currentUser } from "@clerk/nextjs/server"
import { eligiblePlatformOwner } from "@/convex/tenant"

// Limit this pilot to the same verified account as the platform owner.
// Only use server-side session and active membership data.
export async function canCheckPurchaseLimits(
  userId: string,
  membership: { authUserId: string; clerkUserId?: string },
  onUnavailable?: () => void,
) {
  if (
    !userId ||
    !membership?.authUserId ||
    (membership.clerkUserId && membership.clerkUserId !== userId)
  )
    return false
  try {
    const user = await currentUser()
    if (!user) {
      onUnavailable?.()
      return false
    }
    if (user.id !== userId) return false
    const address =
      user.primaryEmailAddress ??
      (user.primaryEmailAddressId
        ? user.emailAddresses?.find((entry) => entry.id === user.primaryEmailAddressId)
        : undefined)
    return (
      eligiblePlatformOwner({
        authUserId: membership.authUserId,
        clerkUserId: user.id,
        email: address?.emailAddress,
        emailVerified: address?.verification?.status === "verified",
        name: user.fullName ?? undefined,
      }) === true
    )
  } catch {
    // A transient failure of the optional check must not interrupt the calculator.
    onUnavailable?.()
    return false
  }
}
