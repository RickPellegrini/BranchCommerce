"use client"
import { rememberPlan } from "@/components/onboarding/intent"
import { useSearchParams } from "next/navigation"
import { Suspense, useEffect, type ReactNode } from "react"

function CapturePlan() {
  const params = useSearchParams()

  useEffect(() => {
    if (params.get("switch_account") !== "1") rememberPlan(params)
  }, [params])
  return null
}

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="bc-auth">
      <Suspense fallback={null}>
        <CapturePlan />
      </Suspense>
      <section className="bc-auth-hero">
        <div className="bc-brand">
          <span className="bc-brand-mark">b.</span>branch.
        </div>
        <div>
          <h1>Seu negócio, em um só lugar.</h1>
          <p>O cadastro é gratuito. Você só paga quando confirma a compra no Mercado Pago.</p>
        </div>
        <span>BranchCommerce</span>
      </section>
      <div className="bc-auth-form">{children}</div>
    </main>
  )
}
