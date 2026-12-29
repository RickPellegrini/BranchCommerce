"use client"

import { SignIn, useAuth, useClerk } from "@clerk/nextjs"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { clearIntent } from "@/components/onboarding/intent"
import { Button } from "@/components/workspace/primitives"

export function ClerkSignIn() {
  const { isLoaded, isSignedIn, sessionId } = useAuth()
  const clerk = useClerk()
  const router = useRouter()
  const searchParams = useSearchParams()
  const shouldSwitchAccount = searchParams.get("switch_account") === "1"
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function switchAccount() {
    if (!shouldSwitchAccount || !isSignedIn || !sessionId || busy) return
    setBusy(true)
    setFailed(false)
    try {
      await clerk.signOut(
        () => {
          clearIntent()
          router.replace("/sign-in")
        },
        { sessionId },
      )
    } catch {
      setBusy(false)
      setFailed(true)
    }
  }

  if (shouldSwitchAccount && !isLoaded) {
    return <p role="status">Verificando sua sessão…</p>
  }

  if (shouldSwitchAccount && isSignedIn) {
    return (
      <div className="w-full max-w-sm space-y-4 rounded-xl border bg-card p-6 text-center shadow-sm">
        <h1 className="text-xl font-semibold">Trocar de conta?</h1>
        <p className="text-sm text-muted-foreground">
          Você já está conectado. Para entrar com outro e-mail, encerre a sessão atual.
        </p>
        {failed && (
          <p role="alert" className="bc-alert error">
            Não foi possível sair. Tente novamente ou volte ao painel.
          </p>
        )}
        <div className="grid gap-2">
          <Button type="button" disabled={busy} onClick={switchAccount}>
            {busy ? "Saindo…" : "Sair e trocar de conta"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => router.replace("/dashboard")}
          >
            Voltar ao painel
          </Button>
        </div>
      </div>
    )
  }

  return (
    <SignIn
      routing="path"
      path="/sign-in"
      signUpUrl="/sign-up"
      oauthFlow="redirect"
      oidcPrompt="select_account"
      fallbackRedirectUrl="/dashboard"
    />
  )
}
