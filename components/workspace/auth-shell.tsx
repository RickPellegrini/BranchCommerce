import type { ReactNode } from "react"
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="bc-auth">
      <section className="bc-auth-hero">
        <div className="bc-brand">
          <span className="bc-brand-mark">b.</span>branch.
        </div>
        <div>
          <h1>Seu negócio, em um só lugar.</h1>
          <p>Gerencie suas vendas, finanças e documentos em um espaço privado para sua empresa.</p>
        </div>
        <span>BranchCommerce</span>
      </section>
      <div className="bc-auth-form">{children}</div>
    </main>
  )
}
