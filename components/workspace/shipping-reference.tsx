"use client"
import { useState } from "react"
import { Input, Button } from "./primitives"
import {
  estimateGreenShipping,
  SHIPPING_REFERENCE_URL,
  SHIPPING_REFERENCE_CHECKED,
  SHIPPING_REFERENCE_ROWS,
  SHIPPING_PRICE_BANDS,
} from "@/lib/mercadolivre/shipping-reference"
const brl = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
export function ShippingReference({
  price: fixedPrice,
  onApply,
}: {
  price?: string
  onApply?: (value: number) => void
}) {
  const [price, setPrice] = useState("")
  const [grams, setGrams] = useState("")
  const [eligible, setEligible] = useState(false)
  const [fast, setFast] = useState(false)
  const estimate = eligible
    ? estimateGreenShipping(Number(fixedPrice ?? price), Number(grams), fast)
    : null
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <div>
        <h3 className="font-semibold">Referência oficial de frete Mercado Livre</h3>
        <p className="bc-subtle">
          Agências, Coleta e Full · tabela consultada em {SHIPPING_REFERENCE_CHECKED}. A cobrança
          final aparece no detalhe da venda.
        </p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={eligible} onChange={(e) => setEligible(e.target.checked)} />{" "}
        Produto novo, reputação verde / MercadoLíder / sem reputação, sem categoria especial.
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {fixedPrice === undefined && (
          <label className="bc-field">
            Preço de venda (R$)
            <Input
              type="number"
              min="0.01"
              step="0.01"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
        )}
        <label className="bc-field">
          Peso faturável (g)
          <Input type="number" min="1" value={grams} onChange={(e) => setGrams(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={fast} onChange={(e) => setFast(e.target.checked)} /> Frete
          grátis rápido opcional abaixo de R$ 79
        </label>
      </div>
      {estimate !== null && (
        <div className="flex items-center justify-between gap-3">
          <strong>Frete estimado: {brl(estimate)}</strong>
          {onApply && (
            <Button type="button" size="sm" onClick={() => onApply(estimate)}>
              Usar na simulação
            </Button>
          )}
        </div>
      )}
      <p className="bc-subtle">
        Peso faturável inclui o efeito dimensional. Flex e Turbo usam custo contratado; Full pode
        ter tarifas adicionais. Categorias especiais e usados exigem cotação própria.
      </p>
      <details>
        <summary className="cursor-pointer text-sm font-medium">
          Ver tabela completa (30 pesos × 8 preços)
        </summary>
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className="p-2 text-left">Até (kg)</th>
                {SHIPPING_PRICE_BANDS.map((b) => (
                  <th key={b} className="p-2 text-right whitespace-nowrap">
                    {b}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SHIPPING_REFERENCE_ROWS.map(([weight, ...costs], i) => (
                <tr key={i} className="border-t">
                  <td className="p-2 whitespace-nowrap">
                    {weight === null ? "Mais de 150" : (weight / 1000).toLocaleString("pt-BR")}
                  </td>
                  {costs.map((c, j) => (
                    <td key={j} className="p-2 text-right whitespace-nowrap">
                      {brl(c / 100)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="bc-subtle">
          Abaixo de R$ 19, o custo padrão fica limitado à metade do preço do produto. A opção de
          frete rápido abaixo de R$ 79 utiliza a quarta coluna.
        </p>
      </details>
      <a
        className="text-sm underline"
        href={SHIPPING_REFERENCE_URL}
        target="_blank"
        rel="noreferrer"
      >
        Consultar tabela e exceções no Mercado Livre
      </a>
    </div>
  )
}
