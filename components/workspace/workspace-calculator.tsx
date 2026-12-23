"use client"
import {
  standardScenario,
  standardDelivery,
  type ShippingEstimate,
} from "@/lib/mercadolivre/shipping-reference"
import { HelpHint } from "./help-hint"
import { useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { calculateScenario } from "@/extensions/branch-hunter/src/domain/profit-core"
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
  const [estimateLabel, setEstimateLabel] = useState("")
  const [shippingApi, setShippingApi] = useState(false)
  const [fixedFee, setFixedFee] = useState<number | null>(null)
  const [source, setSource] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const scenario = calculateScenario(
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        value.trim() === "" ? NaN : Number(value),
      ]),
    ) as Parameters<typeof calculateScenario>[0],
  )
  const calculated = scenario.missing.includes("marketplaceFee") ? null : scenario.result
  const missingLabels: Record<string, string> = {
    productCost: "custo de aquisição",
    marketplaceFee: "tarifa",
    shipping: "frete",
    tax: "imposto",
    packaging: "embalagem",
    full: "Full",
    credit: "crédito Flex",
    otherCosts: "outros custos",
  }
  async function quote(listingType = context.listing_type_id) {
    setBusy(true)
    setError("")
    setFixedFee(null)
    const manual = values.shipping !== "" && !shippingApi && !shippingReference
    const fallback =
      context.condition === "new" && standardDelivery(context.shipping_mode, context.logistic_type)
        ? standardScenario({
            price: Number(values.price),
            dimensions: context.dimensions,
            physicalGrams: Number(context.billable_weight),
          })
        : null
    function applyShipping(estimate: ShippingEstimate | null) {
      if (manual) return
      const valid = estimate && Number.isFinite(estimate.cost) && estimate.cost >= 0
      const grams = estimate?.grams
      const weight = grams ? " · " + (grams / 1000).toLocaleString("pt-BR") + " kg" : ""
      const label =
        estimate?.source === "flex"
          ? "Custo Flex da empresa antes de créditos"
          : estimate?.source === "assumed"
            ? "Simulação com peso suposto"
            : estimate?.source === "category"
              ? "Simulação com anúncios da mesma categoria"
              : estimate?.standardOnly
                ? "Simulação de envio padrão"
                : estimate?.source === "dimensions"
                  ? "Cotação com as medidas do pacote"
                  : "Estimativa por peso"
      setEstimateLabel(valid ? label + weight : "")
      setShippingApi(!!valid)
      setShippingReference(false)
      setValues((v) => ({ ...v, shipping: valid ? String(estimate.cost) : "" }))
    }
    try {
      const params = new URLSearchParams({
        ...context,
        listing_type_id: listingType,
        organizationId,
        price: values.price,
        auto_shipping: "true",
      })
      if (!context.dimensions) params.delete("dimensions")
      const res = await fetch("/api/ml/quote?" + params, { cache: "no-store" })
      const json = await res.json()
      if (!res.ok || !json.ok || json.data?.organizationId !== organizationId)
        throw new Error(json.error ?? "Confira os dados da cotação.")
      const feeValid = Number.isFinite(json.data.saleFee)
      setFixedFee(json.data.fixedFee ?? null)
      setValues((v) => ({ ...v, marketplaceFee: feeValid ? String(json.data.saleFee) : "" }))
      applyShipping(json.data.shippingEstimate ?? fallback)
      if (!feeValid) setError("Frete preservado. Informe a tarifa de venda.")
      else if (!manual && !json.data.shippingEstimate && !fallback)
        setError("Informe o custo da sua modalidade de envio.")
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
      setValues((v) => ({ ...v, marketplaceFee: "" }))
      applyShipping(fallback)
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
          Simule uma venda com seus custos e confira a origem do frete.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border bg-card p-6 space-y-4">
          <div className="bc-help-title">
            <h2 className="font-semibold">Valores da venda (R$)</h2>
            <HelpHint label="Valores da venda">
              Informe os valores por unidade para simular o resultado. Custos desconhecidos devem
              ser preenchidos antes de confiar no lucro.
            </HelpHint>
          </div>
          {(
            [
              ["price", "Preço de venda"],
              ["productCost", "Custo de aquisição"],

              ["marketplaceFee", "Tarifa de venda (manual ou consultada)"],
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
                    ...(shippingApi || shippingReference ? { shipping: "" } : {}),
                  }))
                  setShippingApi(false)
                  setShippingReference(false)
                  if (values.price && context.category_id) void quote(key)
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
            <div className="bc-help-title">
              <h2 className="font-semibold">Consultar tarifa</h2>
              <HelpHint label="Tarifa">
                A consulta usa o preço e o tipo de anúncio. O frete depende dos dados de envio
                disponíveis.
              </HelpHint>
            </div>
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
                    if (shippingReference || shippingApi) {
                      setValues((v) => ({ ...v, shipping: "" }))
                      setShippingReference(false)
                      setShippingApi(false)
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
            <div className="bc-option-card">
              <div>
                <div className="bc-help-title">
                  <strong>Frete grátis</strong>
                  <HelpHint label="Frete grátis">
                    O comprador pode receber frete grátis e o vendedor ainda pagar pelo envio.
                  </HelpHint>
                </div>
                <p>Grátis para o comprador.</p>
              </div>
              <input
                className="bc-switch"
                type="checkbox"
                role="switch"
                aria-label="Frete grátis para o comprador"
                disabled={busy}
                checked={context.free_shipping === "true"}
                onChange={(e) => {
                  setContext((c) => ({ ...c, free_shipping: String(e.target.checked) }))
                  setValues((v) => ({
                    ...v,
                    marketplaceFee: "",
                    ...(shippingApi || shippingReference ? { shipping: "" } : {}),
                  }))
                  setShippingApi(false)
                  setShippingReference(false)
                  setSource("")
                }}
              />
            </div>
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
              A tarifa já inclui a parcela fixa. Confira se há cobrança adicional de envio.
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
            <p className="bc-subtle">{estimateLabel}. O valor final depende do envio da venda.</p>
          )}
          {shippingReference && (
            <p className="bc-subtle">
              Frete estimado pela tabela para produto novo e reputação verde. Categorias especiais
              podem variar.
            </p>
          )}
          <section className="rounded-2xl bg-emerald-900 p-6 text-white space-y-2">
            <div className="bc-help-title">
              <h2 className="text-sm text-emerald-100">
                {scenario.missing.includes("shipping")
                  ? "Informe o frete para calcular"
                  : scenario.missing.length
                    ? "Lucro simulado parcial"
                    : "Lucro estimado por unidade"}
              </h2>
              <HelpHint label="Lucro estimado">
                Resultado após descontar os custos informados. A margem divide o lucro pelo preço de
                venda; o ROI considera o custo investido.
              </HelpHint>
            </div>
            <p className="text-4xl font-semibold">
              {calculated ? money(calculated.netProfit) : "—"}
            </p>
            {scenario.missing.length > 0 && (
              <p className="text-sm text-emerald-100">
                {scenario.missing.includes("shipping")
                  ? "O frete é necessário para calcular o lucro e a margem."
                  : `Sem incluir ${scenario.missing.map((key) => missingLabels[key] || key).join(", ")}. Preencha os valores para refinar a margem.`}
              </p>
            )}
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
                Confira o preço, a tarifa e o frete para simular a margem.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
