"use client"
import { Suspense, useEffect, useRef } from "react"
import { CatalogValidation } from "./validation"
import { queryBranch } from "@/extensions/branch-hunter/src/app-bridge.js"
import "@/extensions/branch-hunter/src/offer-stock.js"
import "@/extensions/branch-hunter/src/offer-logistics.js"
import "@/extensions/branch-hunter/src/catalog-offers.js"

type Catalog = {
  button: string
  dialog: string
  bind(options: object): { reset(offer?: object): void }
}

// Use the same popup and authenticated bridge when a catalog link is opened
// without the Chrome extension. Only the product identifier comes from the URL.
export default function CatalogPage() {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    const popup = (globalThis as typeof globalThis & { BranchCatalog: Catalog }).BranchCatalog
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" })
    root.innerHTML = `<style>
    :host{--ink:#162d29;--muted:#566b65;--stroke:#dce5e1;--light:#f2f6f4;--primary:#10694f;--tint:#eaf8f0;font:14px/1.4 system-ui}
    *{box-sizing:border-box}[hidden]{display:none!important}.ico{width:16px;height:16px}
    button{font:inherit;color:inherit}#seeOffers{width:100%}
    </style>${popup.button}${popup.dialog}`
    const input = el.parentElement?.querySelector("input")
    if (!input) return
    const params = new URLSearchParams(location.search)
    const read = () => ({
      product_id: input.value.trim().toUpperCase(),
      candidate_ids:
        input.value === params.get("produto") ? params.get("ofertas") || undefined : undefined,
    })
    const session = popup.bind({
      $: (id: string) => root.getElementById(id),
      money: (n: number) => n.toLocaleString("pt-BR", { currency: "BRL", style: "currency" }),
      request: (type: string, params: object) => queryBranch(location.origin, type, params),
      read,
      company: () => undefined,
      alive: () => el.isConnected,
    })
    const change = () => {
      const offer = read()
      session.reset(/^MLB\d{1,18}$/.test(offer.product_id) ? offer : {})
    }
    const fromUrl = new URLSearchParams(location.search).get("produto")
    if (fromUrl && /^MLB\d{1,18}$/.test(fromUrl)) input.value = fromUrl
    change()
    input.addEventListener("input", change)
    return () => {
      input.removeEventListener("input", change)
      session.reset()
    }
  }, [])
  return (
    <main className="grid min-h-screen place-items-center bg-[#f3f6f3] p-5 text-[#162d29]">
      <section className="w-full max-w-sm rounded-2xl border border-[#dce5e1] bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold text-[#10694f]">Branch Hunter · Calculadora</p>
        <h1 className="mt-2 mb-5 text-xl font-semibold">Concorrentes do catálogo</h1>
        <label className="text-sm">
          Código do produto no Mercado Livre
          <input
            className="mt-2 mb-4 block w-full rounded-lg border border-[#ccdcd3] p-3 font-mono uppercase"
            maxLength={21}
            autoComplete="off"
            placeholder="MLB…"
          />
        </label>
        <div ref={host} />
        <Suspense fallback={null}>
          <CatalogValidation />
        </Suspense>
      </section>
    </main>
  )
}
