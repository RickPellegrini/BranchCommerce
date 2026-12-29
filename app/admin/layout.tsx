"use client"
import { usePathname } from "next/navigation"
import { PracticeSession } from "@/components/billing/practice-memory"
import { useAuth } from "@clerk/nextjs"
import { useAction, useConvexAuth } from "convex/react"
import { useEffect, useState, type ReactNode } from "react"
import { api } from "@/convex/_generated/api"
import { ConnectionStatus } from "@/components/organizations/connection-status"

export default function AdminLayout({ children }: { children: ReactNode }) {
  const path = usePathname()
  const { userId } = useAuth()
  const { isAuthenticated } = useConvexAuth()
  if (!userId || !isAuthenticated) return <ConnectionStatus />
  const secured = <VerifiedSession key={userId}>{children}</VerifiedSession>
  return path === "/admin/simulador" ? (
    <PracticeSession key={userId}>{secured}</PracticeSession>
  ) : (
    secured
  )
}

// Convex still verifies both the primary address and the bound account on
// every privileged operation. Keep the proof fresh while this page is in use.
function VerifiedSession({ children }: { children: ReactNode }) {
  const confirm = useAction(api.verifiedIdentity.confirm)
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading")
  const [paused, setPaused] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let timeout: number
    const syncTab = () => {
      window.clearTimeout(timeout)
      if (document.hidden)
        timeout = window.setTimeout(() => {
          setPaused(true)
          setStatus("loading")
        }, 10000)
      else setPaused(false)
    }
    document.addEventListener("visibilitychange", syncTab)
    return () => {
      document.removeEventListener("visibilitychange", syncTab)
      window.clearTimeout(timeout)
    }
  }, [])
  useEffect(() => {
    if (paused) return
    let current = true
    let timer: number
    async function refresh() {
      const verified = await confirm({}).catch(() => false)
      if (!current) return
      setStatus(verified ? "ready" : "failed")
      if (verified) timer = window.setTimeout(refresh, 30000)
    }
    void refresh()
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [confirm, attempt, paused])
  if (status === "ready") return children
  if (status === "failed")
    return (
      <main className="bc-onboarding">
        <section className="bc-panel space-y-4 text-center">
          <p role="alert">
            Não foi possível confirmar o e-mail principal da sua conta. Confira se ele está
            verificado e tente de novo.
          </p>
          <button
            type="button"
            className="bc-button bc-button-default"
            onClick={() => {
              setStatus("loading")
              setAttempt((n) => n + 1)
            }}
          >
            Tentar novamente
          </button>
        </section>
      </main>
    )
  return <ConnectionStatus />
}
