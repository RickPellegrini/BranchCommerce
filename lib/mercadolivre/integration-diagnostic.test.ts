import { describe, expect, it } from "vitest"
import { classifyIntegrationError } from "./integration-diagnostic"
describe("marketplace integration diagnostics", () => {
  it("distinguishes missing and mismatched server keys without leaking the error", () => {
    for (const text of [
      "ConvexError: Acesso de integracao restrito ao servidor.",
      "STORE_SERVER_KEY ou TOKEN_ENCRYPTION_KEY nao definido.",
    ]) {
      const result = classifyIntegrationError("connection", new Error(text + " PRIVATE_SECRET"))
      expect(result.code).toBe("server_key_mismatch")
      expect(JSON.stringify(result)).not.toContain("PRIVATE_SECRET")
    }
  })
  it("separates a disconnected account from a provider or session error", () => {
    expect(
      classifyIntegrationError("connection", new Error("Conta do Mercado Livre nao conectada."))
        .code,
    ).toBe("account_not_connected")
    expect(classifyIntegrationError("provider", new Error("secret payload")).code).toBe(
      "provider_unavailable",
    )
    expect(classifyIntegrationError("session", new Error("secret payload")).code).toBe(
      "session_unavailable",
    )
  })
})
