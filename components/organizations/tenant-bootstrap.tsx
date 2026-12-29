"use client"

import { useAuth } from "@clerk/nextjs"
import { usePathname } from "next/navigation"
import { useAction, useConvexAuth, useMutation } from "convex/react"
import { useEffect, useRef } from "react"

import { api } from "@/convex/_generated/api"

export function TenantBootstrap() {
  const { isLoaded, isSignedIn, userId } = useAuth()
  const { isAuthenticated: isConvexAuthenticated } = useConvexAuth()
  const confirm = useAction(api.verifiedIdentity.confirm)
  const admin = usePathname()?.startsWith("/admin")
  const acceptPendingInvitations = useMutation(api.organizations.acceptPendingInvitations)
  const bootstrappedUserIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !isConvexAuthenticated || !userId) {
      bootstrappedUserIdRef.current = null
      return
    }
    if (admin || bootstrappedUserIdRef.current === userId) return

    bootstrappedUserIdRef.current = userId
    void confirm({})
      .then(async (verified) => {
        if (verified && bootstrappedUserIdRef.current === userId) await acceptPendingInvitations()
        else if (bootstrappedUserIdRef.current === userId) bootstrappedUserIdRef.current = null
      })
      .catch(() => {
        bootstrappedUserIdRef.current = null
      })
  }, [
    admin,
    confirm,
    acceptPendingInvitations,
    isConvexAuthenticated,
    isLoaded,
    isSignedIn,
    userId,
  ])

  return null
}
