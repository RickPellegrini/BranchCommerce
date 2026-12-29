"use client"
import { rememberPlan } from "@/components/onboarding/intent"
import { useEffect, type ReactNode } from "react"
export function AuthShell({ children }: { children: ReactNode }) {
  useEffect(() => {
    rememberPlan()
  }, [])
  return (
    <main className="bc-auth">
      <section className="bc-auth-hero">
        <div className="bc-brand">
          <span className="bc-brand-mark">b.</span>branch.
        </div>
        <div>
          <h1>Seu negócio, em um só lugar.</h1>
          <p>
            Crie sua conta, cadastre a empresa e escolha seu plano. O cadastro é gratuito. Você só
            paga ao confirmar a compra no Mercado Pago.
          </p>
        </div>
        <span>BranchCommerce</span>
      </section>
      <div className="bc-auth-form">{children}</div>
    </main>
  )
}
