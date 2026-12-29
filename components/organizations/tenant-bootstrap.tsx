"use client"

import { useUser } from "@clerk/nextjs"
import { usePathname } from "next/navigation"
import { useAction, useConvexAuth, useMutation } from "convex/react"
import { useEffect, useRef } from "react"

import { api } from "@/convex/_generated/api"

export function TenantBootstrap() {
  const { user } = useUser()
  const email = user?.primaryEmailAddress
  const identity =
    user && email?.verification?.status === "verified" ? user.id + ":" + email.id : null
  const { isAuthenticated: isConvexAuthenticated } = useConvexAuth()
  const confirm = useAction(api.verifiedIdentity.confirm)
  const pathname = usePathname()
  const admin = pathname === "/admin" || pathname?.startsWith("/admin/")
  const acceptPendingInvitations = useMutation(api.organizations.acceptPendingInvitations)
  const completed = useRef<string | null>(null)

  useEffect(() => {
    if (!isConvexAuthenticated || !identity) {
      completed.current = null
      return
    }
    if (admin || completed.current === identity) return

    // A result from an earlier account or route must not act on the new session.
    let current = true
    void confirm({})
      .then(async (verified) => {
        if (!verified || !current) return
        await acceptPendingInvitations()
        if (current) completed.current = identity
      })
      .catch(() => {
        // Leave the identity unconfirmed so a reconnect can retry.
      })
    return () => {
      current = false
    }
  }, [admin, confirm, acceptPendingInvitations, isConvexAuthenticated, identity])

  return null
}
