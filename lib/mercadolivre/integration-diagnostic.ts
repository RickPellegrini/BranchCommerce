export type IntegrationStage = "session" | "tenant" | "connection" | "provider"

export function classifyIntegrationError(stage: IntegrationStage, error: unknown) {
  const message = error instanceof Error ? error.message : ""
  if (
    message.includes("Acesso de integracao restrito ao servidor") ||
    message.includes("STORE_SERVER_KEY ou TOKEN_ENCRYPTION_KEY nao definido")
  ) {
    return {
      code: "server_key_mismatch",
      message:
        "A chave de comunicação entre Vercel e Convex está ausente ou divergente. Solicite a configuração ao administrador.",
      status: 503,
    }
  }
  if (message.includes("Conta do Mercado Livre nao conectada")) {
    return {
      code: "account_not_connected",
      message: "Conecte sua conta do Mercado Livre nas configurações.",
      status: 409,
    }
  }
  if (
    stage === "session" ||
    message.includes("Usuario nao autenticado") ||
    message.includes("Token Convex da sessao")
  ) {
    return {
      code: "session_unavailable",
      message: "Não foi possível autenticar a sessão. Saia da conta e entre novamente.",
      status: 401,
    }
  }
  if (stage === "provider") {
    return {
      code: "provider_unavailable",
      message: "Não foi possível consultar a API do Mercado Livre. Verifique a conexão da conta.",
      status: 502,
    }
  }
  return {
    code: "connection_check_failed",
    message: "Não foi possível verificar a integração. Tente novamente.",
    status: 502,
  }
}
