// Official ML Help 40538, checked 2026-12-23. Amounts in cents. New products only,
// green / MercadoLíder / no reputation; excludes special categories. Reference only.
export const SHIPPING_REFERENCE_URL = "https://www.mercadolivre.com.br/ajuda/40538"
export const SHIPPING_REFERENCE_CHECKED = "23/12/2026"
export const SHIPPING_PRICE_BANDS = [
  "Até R$ 18,99",
  "R$ 19–48,99",
  "R$ 49–78,99",
  "R$ 79–99,99",
  "R$ 100–119,99",
  "R$ 120–149,99",
  "R$ 150–199,99",
  "R$ 200+",
]
export {
  estimateGreenShipping,
  SHIPPING_REFERENCE_ROWS,
  parcelGrams,
  standardScenario,
} from "@/extensions/branch-hunter/src/domain/shipping-reference"
export type { ShippingEstimate } from "@/extensions/branch-hunter/src/domain/shipping-reference"

// An absent seller profile is different from an explicitly unrated account.
export function greenEligibility(raw: unknown): boolean | null {
  if (!raw || typeof raw !== "object") return null
  const profile =
    "seller_reputation" in raw ? raw.seller_reputation : "reputation" in raw ? raw.reputation : null
  if (!profile || typeof profile !== "object") return null
  if (
    "power_seller_status" in profile &&
    ["silver", "gold", "platinum"].includes(String(profile.power_seller_status))
  )
    return true
  if (!("level_id" in profile)) return null
  if (profile.level_id === null || profile.level_id === "5_green") return true
  return typeof profile.level_id === "string" && /^[1-4]_/.test(profile.level_id) ? false : null
}

export function standardDelivery(mode?: string | null, logistics?: string | null) {
  return (
    (!mode || mode === "me2") &&
    (!logistics || ["drop_off", "cross_docking", "xd_drop_off", "fulfillment"].includes(logistics))
  )
}
