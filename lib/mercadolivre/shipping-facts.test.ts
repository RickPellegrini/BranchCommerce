import { describe, expect, it } from "vitest"
import { shippingFacts } from "./shipping-facts"

describe("dados logísticos", () => {
  it("prioriza o envio e aceita os formatos de logística", () => {
    expect(
      shippingFacts(
        { status: "delivered", logistic_type: "fulfillment", mode: "me2" },
        { logistic_type: "self_service" },
      ),
    ).toEqual({ status: "delivered", logisticType: "fulfillment", mode: "me2" })
    expect(
      shippingFacts({ status: "shipped", logistic: { type: "self_service", mode: "me2" } })
        .logisticType,
    ).toBe("self_service")
  })
  it("usa o registro do pedido quando o envio não informa o tipo", () => {
    expect(
      shippingFacts({ status: "delivered" }, { logistic_type: "xd_drop_off", mode: "me2" }),
    ).toEqual({ status: "delivered", logisticType: "xd_drop_off", mode: "me2" })
  })
  it("não deduz modalidade a partir de me2 ou dados inválidos", () => {
    expect(shippingFacts({ mode: "me2", logistic: { type: "me2" } }, null)).toEqual({
      status: null,
      logisticType: null,
      mode: "me2",
    })
    expect(shippingFacts(null)).toEqual({ status: null, logisticType: null, mode: null })
  })
})
