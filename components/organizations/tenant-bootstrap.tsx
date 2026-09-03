"use client"

import { useAuth } from "@clerk/nextjs"
import { useConvexAuth, useMutation } from "convex/react"
import { useEffect, useRef } from "react"

import { api } from "@/convex/_generated/api"

export function TenantBootstrap() {
  const { isLoaded, isSignedIn, userId } = useAuth()
  const { isAuthenticated: isConvexAuthenticated } = useConvexAuth()
  const acceptPendingInvitations = useMutation(api.organizations.acceptPendingInvitations)
  const bootstrappedUserIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !isConvexAuthenticated || !userId) {
      bootstrappedUserIdRef.current = null
      return
    }
    if (bootstrappedUserIdRef.current === userId) return

    bootstrappedUserIdRef.current = userId
    void acceptPendingInvitations().catch((error) => {
      bootstrappedUserIdRef.current = null
      console.error("Falha ao aceitar convites pendentes.", error)
    })
  }, [acceptPendingInvitations, isConvexAuthenticated, isLoaded, isSignedIn, userId])

  return null
}
