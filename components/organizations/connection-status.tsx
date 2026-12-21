"use client"

import { UserButton } from "@clerk/nextjs"
import { useEffect, useState } from "react"

import { Button } from "@/components/workspace/primitives"

const messages: Record<string, string> = {
  not_signed_in: "Sua sessão expirou. Entre novamente.",
  clerk_token_unavailable:
    "O Clerk não conseguiu emitir um token para o Convex. Verifique a integração de autenticação.",
  convex_not_configured: "O endereço do Convex não foi configurado.",
  convex_auth_or_connection_failed: "O servidor não conseguiu autenticar a sessão no Convex.",
  ok: "O servidor autenticou sua sessão, mas a conexão em tempo real do navegador não terminou. Verifique a rede ou bloqueadores.",
  unavailable: "Não foi possível verificar a conexão com o servidor.",
  checking: "Verificando a sessão e a conexão com o Convex…",
}

export function ConnectionStatus() {
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(async () => {
      setStatus("checking")
      const deadline = window.setTimeout(() => {
        if (!controller.signal.aborted) {
          setStatus("unavailable")
          controller.abort()
        }
      }, 12000)
      try {
        const response = await fetch("/api/auth/convex-status", {
          signal: controller.signal,
          cache: "no-store",
        })
        const data: { code?: string } = await response.json()
        if (!controller.signal.aborted)
          setStatus(data.code && Object.hasOwn(messages, data.code) ? data.code : "unavailable")
      } catch {
        if (!controller.signal.aborted) setStatus("unavailable")
      } finally {
        window.clearTimeout(deadline)
      }
    }, 8000)
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [])

  return (
    <main className="bc-onboarding">
      <section className="bc-panel space-y-4 text-center">
        <p className="font-semibold">Carregando seu espaço de trabalho</p>
        <p role="status" className="text-sm text-muted-foreground">
          {status ? messages[status] : "Conectando sua sessão…"}
        </p>
        {status && status !== "checking" && (
          <>
            <p className="text-xs text-muted-foreground">Diagnóstico: {status}</p>
            <div className="flex items-center justify-center gap-3">
              <Button variant="outline" onClick={() => window.location.reload()}>
                Tentar novamente
              </Button>
              <UserButton />
            </div>
          </>
        )}
      </section>
    </main>
  )
}
