"use client"
import { useEffect, useMemo, useRef, useState } from "react"
import { ChartNoAxesCombined } from "lucide-react"
type Day = { date: string; amount: number; orders: number }
const fmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
const short = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 })
export function RevenueTrend({ days }: { days: Day[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [index, setIndex] = useState<number | null>(null)
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  )
  const realDays = useMemo(() => days.filter((d) => d.date <= today), [days, today])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const render = () => {
      const ctx = canvas.getContext("2d")
      if (!ctx) return
      const width = canvas.clientWidth,
        height = canvas.clientHeight
      if (!width || !height) return
      const dpi = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = width * dpi
      canvas.height = height * dpi
      ctx.scale(dpi, dpi)
      const styles = getComputedStyle(canvas)
      const muted = styles.getPropertyValue("--bc-muted").trim() || "#687469"
      const border = styles.getPropertyValue("--bc-line").trim() || "#dce5d7"
      const pad = { left: 55, right: 35, top: 15, bottom: 30 }
      const w = width - pad.left - pad.right,
        h = height - pad.top - pad.bottom
      if (w <= 0 || h <= 0) return
      const peak = Math.max(0, ...realDays.map((d) => d.amount))
      const maxRevenue = peak
        ? Math.ceil(peak / 10 ** Math.floor(Math.log10(peak))) * 10 ** Math.floor(Math.log10(peak))
        : 1
      const maxOrders = Math.max(
        4,
        Math.ceil(Math.max(0, ...realDays.map((d) => d.orders)) / 4) * 4,
      )
      const x = (i: number) =>
        pad.left + (realDays.length <= 1 ? w / 2 : (i / (realDays.length - 1)) * w)
      const y = (v: number, max: number) => pad.top + h - (v / max) * h
      ctx.font = "11px Arial"
      ctx.fillStyle = muted
      for (let i = 0; i <= 4; i++) {
        const pos = pad.top + (h * i) / 4
        ctx.strokeStyle = border
        ctx.beginPath()
        ctx.moveTo(pad.left, pos)
        ctx.lineTo(width - pad.right, pos)
        ctx.stroke()
        ctx.textAlign = "right"
        ctx.fillText("R$ " + short.format(maxRevenue * (1 - i / 4)), pad.left - 7, pos + 4)
        ctx.textAlign = "left"
        ctx.fillText(String(maxOrders * (1 - i / 4)), width - pad.right + 6, pos + 4)
      }
      if (!realDays.length) return
      ctx.textAlign = "center"
      const step = Math.max(1, Math.ceil(realDays.length / 6))
      realDays.forEach((day, i) => {
        if (i % step === 0 || i === realDays.length - 1)
          ctx.fillText(day.date.slice(8) + "/" + day.date.slice(5, 7), x(i), height - 8)
      })
      const gradient = ctx.createLinearGradient(0, pad.top, 0, pad.top + h)
      gradient.addColorStop(0, "rgba(111,173,61,.30)")
      gradient.addColorStop(1, "rgba(111,173,61,.02)")
      ctx.beginPath()
      ctx.moveTo(x(0), pad.top + h)
      realDays.forEach((d, i) => ctx.lineTo(x(i), y(d.amount, maxRevenue)))
      ctx.lineTo(x(realDays.length - 1), pad.top + h)
      ctx.closePath()
      ctx.fillStyle = gradient
      ctx.fill()
      function line(value: (d: Day) => number, max: number, color: string) {
        if (!ctx) return
        ctx.strokeStyle = color
        ctx.lineWidth = 2.5
        ctx.lineJoin = "round"
        ctx.lineCap = "round"
        ctx.beginPath()
        realDays.forEach((d, i) =>
          i === 0 ? ctx.moveTo(x(i), y(value(d), max)) : ctx.lineTo(x(i), y(value(d), max)),
        )
        ctx.stroke()
        realDays.forEach((d, i) => {
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(x(i), y(value(d), max), 2.7, 0, Math.PI * 2)
          ctx.fill()
        })
      }
      line((d) => d.amount, maxRevenue, "#659a39")
      line((d) => d.orders, maxOrders, "#437bc2")
    }
    render()
    const observer = new ResizeObserver(render)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [realDays])
  const active = index == null ? null : realDays[index]
  return (
    <div className="bc-panel bc-trend-card">
      <div className="bc-row bc-between">
        <div>
          <div className="bc-row">
            <ChartNoAxesCombined size={19} className="text-primary" />
            <h3 className="font-semibold">Evolução de vendas</h3>
          </div>
          <p className="bc-subtle">Receita e pedidos pagos por dia</p>
        </div>
      </div>
      <div className="bc-chart-legend">
        <span>
          <i style={{ background: "#659a39" }} />
          Receita
        </span>
        <span>
          <i style={{ background: "#437bc2" }} />
          Pedidos
        </span>
      </div>
      <canvas
        ref={ref}
        role="img"
        aria-label="Gráfico de receitas e pedidos; valores disponíveis na tabela abaixo."
        className="bc-trend-canvas"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const ratio = (e.clientX - rect.left - 55) / Math.max(1, rect.width - 90)
          setIndex(
            Math.max(0, Math.min(realDays.length - 1, Math.round(ratio * (realDays.length - 1)))),
          )
        }}
        onMouseLeave={() => setIndex(null)}
      />
      <p className="bc-chart-tooltip" aria-live="polite">
        {active
          ? `${active.date.slice(8)}/${active.date.slice(5, 7)} · ${fmt.format(active.amount)} · ${active.orders} pedidos`
          : "Selecione um ponto para consultar o dia."}
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Ver dados diários</summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {realDays.map((d) => (
            <div className="flex justify-between border-b py-1 gap-2" key={d.date}>
              <span>
                {d.date.slice(8)}/{d.date.slice(5, 7)}
              </span>
              <span>
                {fmt.format(d.amount)} · {d.orders} pedidos
              </span>
            </div>
          ))}
        </div>
      </details>
    </div>
  )
}
