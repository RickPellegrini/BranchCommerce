import type { Id } from "@/convex/_generated/dataModel"

type Item = { productId: Id<"supplyInventory">; quantity: number }
type Batch = { organizationId: Id<"organizations">; items: Item[]; at: number }
type Balance = { productId: Item["productId"]; available: number; transferQty: number | null }

// Temporary handoff between two client screens in this tab. No product IDs in
// the URL, no browser storage and no reservation or draft mutation on navigation.
let pending: Batch | undefined
export function stageBatch(organizationId: Batch["organizationId"], items: Item[]) {
  pending = { organizationId, items, at: Date.now() }
}

export function validateBatch(items: Item[], products: Balance[]) {
  if (
    !items.length ||
    items.length > 100 ||
    new Set(items.map((i) => i.productId)).size !== items.length
  )
    return false
  const balances = new Map(products.map((p) => [p.productId, p]))
  return items.every(({ productId, quantity }) => {
    const product = balances.get(productId)
    return (
      product &&
      Number.isSafeInteger(quantity) &&
      quantity > 0 &&
      quantity <= 1000000 &&
      quantity <= product.available &&
      quantity === product.transferQty
    )
  })
}

export function readBatch(organizationId: Batch["organizationId"], products: Balance[]) {
  return pending?.organizationId === organizationId &&
    Date.now() - pending.at < 10 * 60_000 &&
    validateBatch(pending.items, products)
    ? pending.items
    : []
}

export function clearBatch() {
  pending = undefined
}
