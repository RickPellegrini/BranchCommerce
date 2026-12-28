import type { Id } from "../../convex/_generated/dataModel"
export type FiscalItem = { sku: string; name: string; qty: string }
export type FiscalRow = {
  _id: Id<"fiscalInvoices">
  number: string
  series: string
  date: string
  amountCents: number
  items: FiscalItem[]
  software: string
  reference: string
  canceledAt?: string
  orderId?: string
  source?: "envio" | "faturador"
}
export type FiscalSummary = {
  issuer?: string
  total: number
  active: number
  canceled: number
  activeCents: number
  matched: number
}
export type FiscalPreview = {
  digest: string
  issuer: string
  confirmed: boolean
  newInvoices: number
  newCancellations: number
  duplicates: number
  activeDeltaCents: number
  rows: {
    number: string
    series: string
    date: string
    amountCents: number
    kind: "invoice" | "cancel"
    duplicate: boolean
  }[]
}
