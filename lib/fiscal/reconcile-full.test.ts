import { expect, it } from "vitest"
import { fullDifference, fullSaleFacts } from "./reconcile-full"

const invoice = {
  number: "10",
  series: "3",
  amountCents: 11200,
  items: [
    { sku: "B", qty: "2.0000", name: "B" },
    { sku: "A", qty: "1", name: "A" },
  ],
}
const line = (sku: string, quantity: number) => ({ item: { seller_sku: sku }, quantity })
it("compares quantities per code, merging repeated lines regardless of ordering", () => {
  const same = fullSaleFacts({ order_items: [line(" a ", 1), line("B", 1), line("b", 1)] })
  expect(fullDifference(same, invoice)).toBeUndefined()
  const swapped = fullSaleFacts({ order_items: [line("B", 1), line("A", 2)] })
  expect(fullDifference(swapped, invoice)).toMatchObject({
    codes: true,
    orderUnits: 3,
    invoiceUnits: 3,
  })
})
it("does not invent a value or quantity when missing or incompatible", () => {
  for (const order of [
    { paid_amount: 99 },
    { currency_id: "USD", total_amount: 90 },
    { currency_id: "BRL", total_amount: 123.001 },
    { order_items: [line("A", 0)] },
    { order_items: [line("", 3)] },
  ]) {
    expect(fullDifference(fullSaleFacts(order), invoice)).toBeUndefined()
  }
  expect(
    fullDifference(fullSaleFacts({ currency_id: "BRL", total_amount: 112.01 }), invoice),
  ).toMatchObject({ orderCents: 11201 })
})
