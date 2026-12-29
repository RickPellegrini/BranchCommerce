"use client"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { useState, type ReactNode } from "react"
import {
  LayoutDashboard,
  Building2,
  WalletCards,
  Users,
  GraduationCap,
  TicketPercent,
  Activity,
  History,
  FlaskConical,
  ShieldCheck,
  ArrowLeft,
  Menu,
  X,
} from "lucide-react"
import "./platform-console.css"

const org = "/admin/organizacoes"
const billing = "/admin/assinaturas"
const sections = [
  {
    name: "Plataforma",
    links: [
      { label: "Visão geral", icon: LayoutDashboard, href: org + "?secao=visao" },
      { label: "Empresas", icon: Building2, href: org },
      { label: "Assinaturas", icon: WalletCards, href: billing },
      { label: "Usuários", icon: Users, href: org + "?secao=usuarios" },
      { label: "Mentorias", icon: GraduationCap, href: billing + "?secao=mentorias" },
      { label: "Cupons", icon: TicketPercent, href: billing + "?secao=cupons" },
    ],
  },
  {
    name: "Suporte",
    links: [
      { label: "Diagnóstico", icon: Activity, href: org + "?secao=diagnostico" },
      { label: "Auditoria", icon: History, href: org + "?secao=auditoria" },
      { label: "Simulador", icon: FlaskConical, href: "/admin/simulador" },
    ],
  },
]
export function PlatformShell({ children }: { children: ReactNode }) {
  const path = usePathname()
  const section = useSearchParams().get("secao")
  const active = path + (section ? "?secao=" + section : "")
  const [open, toggle] = useState(false)
  const bill = process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED === "true"
  return (
    <div className="bc-onboarding sa-shell">
      <aside
        className="sa-sidebar"
        data-open={open}
        onKeyDown={(e) => {
          if (e.key === "Escape") toggle(false)
        }}
      >
        <div className="sa-brand">
          <Link href={org} onClick={() => toggle(false)}>
            <b>b.</b>branch.
          </Link>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="sa-links"
            onClick={() => toggle(!open)}
          >
            {open ? <X size={18} /> : <Menu size={18} />} Menu
          </button>
        </div>
        <div id="sa-links">
          <div className="sa-title">
            <ShieldCheck size={18} /> Super Admin
          </div>
          <nav aria-label="Administração da plataforma">
            {sections.map(({ name, links }) => (
              <div key={name}>
                <p>{name}</p>
                {links
                  .filter((l) => bill || l.href.startsWith(org))
                  .map(({ href, icon: Icon, label }) => (
                    <Link
                      key={label}
                      href={href}
                      aria-current={active === href ? "page" : undefined}
                      onClick={() => toggle(false)}
                    >
                      <Icon size={18} aria-hidden />
                      {label}
                    </Link>
                  ))}
              </div>
            ))}
          </nav>
          <Link className="sa-back" href="/dashboard">
            <ArrowLeft size={17} />
            Voltar ao painel
          </Link>
        </div>
      </aside>
      <div className="sa-viewport">{children}</div>
    </div>
  )
}
