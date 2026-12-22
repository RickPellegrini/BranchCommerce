"use client"
import { useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { calculateProfit } from "@/extensions/branch-hunter/src/domain/profit-core"
import { Input } from "./primitives"
import { Button } from "./primitives"
import { ShippingReference } from "./shipping-reference"
import { money } from "./workspace-finance"

export function WorkspaceCalculator({ organizationId }: { organizationId: Id<"organizations"> }) {
  const [values, setValues] = useState({
    price: "",
    productCost: "",
    marketplaceFee: "",
    shipping: "",
    tax: "",
    packaging: "0",
    full: "0",
    credit: "0",
    otherCosts: "0",
  })
  const [context, setContext] = useState({
    category_id: "",
    listing_type_id: "gold_special",
    logistic_type: "",
    shipping_mode: "",
    billable_weight: "",
    dimensions: "",
    free_shipping: "false",
    condition: "new",
  })
  const [shippingReference, setShippingReference] = useState(false)
  const [shippingApi, setShippingApi] = useState(false)
  const [fixedFee, setFixedFee] = useState<number | null>(null)
  const [source, setSource] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const calculated = calculateProfit(
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        value.trim() === "" ? NaN : Number(value),
      ]),
    ) as Parameters<typeof calculateProfit>[0],
  )
  async function quote(listingType = context.listing_type_id) {
    setBusy(true)
    setError("")
    try {
      const params = new URLSearchParams({
        ...context,
        listing_type_id: listingType,
        organizationId,
        price: values.price,
      })
      if (!context.dimensions) params.delete("dimensions")
      const res = await fetch(`/api/ml/quote?${params}`, { cache: "no-store" })
      const json = await res.json()
      if (!res.ok || !json.ok || json.data.organizationId !== organizationId)
        throw new Error(json.error ?? "Tarifa indisponível.")
      setFixedFee(json.data.fixedFee ?? null)
      const shipping = json.data.shippingCost
      const validShipping =
        typeof shipping === "number" && Number.isFinite(shipping) && shipping >= 0
      setValues((v) => ({
        ...v,
        marketplaceFee: String(json.data.saleFee),
        ...(validShipping
          ? { shipping: String(shipping) }
          : shippingApi || (shippingReference && json.data.fixedFee > 0)
            ? { shipping: "" }
            : {}),
      }))
      setShippingApi(validShipping)
      if (validShipping || json.data.fixedFee > 0) setShippingReference(false)
      if (context.dimensions && !validShipping)
        setError(
          "Tarifa consultada, mas o frete não foi retornado. Use a referência oficial ou informe o custo.",
        )
      setSource(
        [
          "Mercado Livre",
          typeof json.data.commissionPercent === "number"
            ? json.data.commissionPercent.toLocaleString("pt-BR") + "%"
            : "",
          json.data.fixedFee > 0 ? "Parcela fixa já incluída de " + money(json.data.fixedFee) : "",
          new Date(json.data.fetchedAt).toLocaleString("pt-BR"),
        ]
          .filter(Boolean)
          .join(" · "),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível consultar.")
      setSource("")
      setValues((v) => ({ ...v, marketplaceFee: "", ...(shippingApi ? { shipping: "" } : {}) }))
      setShippingApi(false)
    } finally {
      setBusy(false)
    }
  }
  function change(key: keyof typeof values, value: string) {
    setValues((prev) => ({
      ...prev,
      [key]: value,
      ...(key === "price" && (shippingReference || shippingApi) ? { shipping: "" } : {}),
      ...(key === "price" && source.startsWith("Mercado Livre") ? { marketplaceFee: "" } : {}),
    }))
    if (key === "shipping" || key === "price") {
      setShippingReference(false)
      setShippingApi(false)
    }
    if (key === "marketplaceFee") setSource("Valor informado manualmente")
    if (key === "price" && source.startsWith("Mercado Livre")) setSource("")
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold">Calculadora de rentabilidade</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Simule uma venda com seus custos reais, sem valores predefinidos.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border bg-card p-6 space-y-4">
          <h2 className="font-semibold">Valores da venda (R$)</h2>
          {(
            [
              ["price", "Preço de venda"],
              ["productCost", "Custo de aquisição"],

              ["shipping", "Frete"],
              ["tax", "Impostos"],
              ["packaging", "Embalagem por unidade"],
              ["full", "Full por unidade (armazenagem e operação)"],
              ["credit", "Crédito Flex confirmado, se ainda não descontado"],
              ["otherCosts", "Outros custos (Ads etc.)"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="grid gap-1 text-sm">
              {label}
              <Input
                type="number"
                min="0"
                step="0.01"
                value={values[key]}
                disabled={busy}
                onChange={(e) => change(key, e.target.value)}
                placeholder="Informe o valor"
              />
            </label>
          ))}
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de anúncio">
            {[
              ["gold_special", "Clássico"],
              ["gold_pro", "Premium"],
            ].map(([key, title]) => (
              <Button
                key={key}
                type="button"
                disabled={busy}
                aria-pressed={key === context.listing_type_id}
                variant={key === context.listing_type_id ? "default" : "outline"}
                onClick={() => {
                  setContext((c) => ({ ...c, listing_type_id: key }))
                  setSource("")
                  setValues((v) => ({
                    ...v,
                    marketplaceFee: "",
                    ...(shippingApi ? { shipping: "" } : {}),
                  }))
                  setShippingApi(false)
                  if (
                    values.price &&
                    context.category_id &&
                    context.logistic_type &&
                    context.shipping_mode &&
                    (context.billable_weight || context.dimensions)
                  )
                    void quote(key)
                  else setError("Preencha preço e dados da cotação para consultar a tarifa.")
                }}
              >
                {title}
              </Button>
            ))}
          </div>
          <p className="text-sm">
            Tarifa ML ·{" "}
            <strong>
              {values.marketplaceFee !== ""
                ? money(Number(values.marketplaceFee))
                : "Aguardando cotação"}
            </strong>
          </p>
          {source && <p className="text-xs text-muted-foreground">{source}</p>}
        </section>
        <div className="space-y-4">
          <section className="rounded-2xl border bg-card p-6 space-y-3">
            <h2 className="font-semibold">Consultar tarifa oficial</h2>
            {(
              [
                ["category_id", "ID da categoria MLB"],
                ["logistic_type", "Tipo logístico"],
                ["shipping_mode", "Modalidade de envio"],
                ["billable_weight", "Peso faturável (g)"],
                [
                  "dimensions",
                  "Dimensões finais (altura x largura x comprimento em cm, peso em g)",
                ],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="grid gap-1 text-sm">
                {label}
                <Input
                  disabled={busy}
                  type={key === "billable_weight" ? "number" : "text"}
                  min={key === "billable_weight" ? 1 : undefined}
                  placeholder={key === "dimensions" ? "Ex.: 10x20x30,1000" : undefined}
                  value={context[key]}
                  onChange={(e) => {
                    const next = e.target.value
                    setContext((c) => ({ ...c, [key]: next }))
                    if (shippingReference) {
                      setValues((v) => ({ ...v, shipping: "" }))
                      setShippingReference(false)
                    }
                    if (source.startsWith("Mercado Livre")) {
                      setSource("")
                      setValues((v) => ({
                        ...v,
                        marketplaceFee: "",
                        ...(shippingApi || shippingReference ? { shipping: "" } : {}),
                      }))
                      setShippingApi(false)
                    }
                  }}
                />
              </label>
            ))}
            <label className="grid gap-1 text-sm">
              Frete grátis
              <select
                className="rounded-lg border bg-background p-2"
                disabled={busy}
                value={context.free_shipping}
                onChange={(e) => {
                  setContext((c) => ({ ...c, free_shipping: e.target.value }))
                  setValues((v) => ({
                    ...v,
                    marketplaceFee: "",
                    ...(shippingApi || shippingReference ? { shipping: "" } : {}),
                  }))
                  setShippingApi(false)
                  setShippingReference(false)
                  setSource("")
                }}
              >
                <option value="false">Não</option>
                <option value="true">Sim</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Condição
              <select
                className="rounded-lg border bg-background p-2"
                disabled={busy}
                value={context.condition}
                onChange={(e) => {
                  setContext((c) => ({ ...c, condition: e.target.value }))
                  setValues((v) => ({
                    ...v,
                    marketplaceFee: "",
                    ...(shippingApi || shippingReference ? { shipping: "" } : {}),
                  }))
                  setShippingApi(false)
                  setShippingReference(false)
                  setSource("")
                }}
              >
                <option value="new">Novo</option>
                <option value="used">Usado</option>
              </select>
            </label>
            <Button disabled={busy} onClick={() => void quote()}>
              {busy ? "Consultando…" : "Buscar tarifa e frete"}
            </Button>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </section>
          {source && fixedFee != null && fixedFee > 0 && (
            <p className="text-sm">
              Já há uma tarifa fixa na cotação. Confira o frete na API para evitar duplicidade.
            </p>
          )}
          {!(source && fixedFee != null && fixedFee > 0) &&
            context.condition === "new" &&
            !["self_service", "turbo"].includes(context.logistic_type) && (
              <ShippingReference
                price={values.price}
                onApply={(amount) => {
                  setValues((v) => ({ ...v, shipping: String(amount) }))
                  setShippingReference(true)
                  setShippingApi(false)
                }}
              />
            )}
          {shippingApi && (
            <p className="bc-subtle">
              Frete cotado pela API do Mercado Livre; não é cobrança confirmada.
            </p>
          )}
          {shippingReference && (
            <p className="bc-subtle">
              Frete estimado pela tabela oficial; não é cobrança confirmada.
            </p>
          )}
          <section className="rounded-2xl bg-emerald-900 p-6 text-white space-y-2">
            <h2 className="text-sm text-emerald-100">Lucro estimado por unidade</h2>
            <p className="text-4xl font-semibold">
              {calculated ? money(calculated.netProfit) : "—"}
            </p>
            {calculated ? (
              <div className="grid grid-cols-2 gap-3 text-sm">
                <p>
                  Margem
                  <br />
                  <strong>
                    {calculated.margin.toLocaleString("pt-BR", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                    %
                  </strong>
                </p>
                <p>
                  ROI sobre aquisição
                  <br />
                  <strong>
                    {calculated.roi === null
                      ? "—"
                      : calculated.roi.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        }) + "%"}
                  </strong>
                </p>
                <p>
                  Total de custos
                  <br />
                  <strong>{money(calculated.totalCosts)}</strong>
                </p>
              </div>
            ) : (
              <p className="text-sm text-emerald-100">
                Preencha todos os custos, inclusive zero quando aplicável.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
