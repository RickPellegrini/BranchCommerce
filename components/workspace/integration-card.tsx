"use client"
import { useEffect, useState, useSyncExternalStore } from "react"
import { Store, Link2, RefreshCw, Unlink, CircleCheck, CircleAlert } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Section } from "./primitives"
type Account = {
  organizationId: string
  configured: boolean
  connected: boolean
  verified?: boolean
  nickname?: string | null
  sellerId?: string
}
function subscribeToNavigation(notify: () => void) {
  window.addEventListener("popstate", notify)
  return () => window.removeEventListener("popstate", notify)
}

function oauthError() {
  const code = new URLSearchParams(window.location.search).get("ml_error")
  if (code === null) return ""
  switch (code) {
    case "configuracao_oauth":
      return "Integração OAuth pendente de configuração."
    case "empresa_alterada":
      return "A empresa ativa mudou. Selecione a empresa correta e tente novamente."
    case "usar_url_integracao":
      return "Acesse pelo domínio principal da plataforma para conectar."
    case "state_invalido":
      return "Sessão de autorização expirada. Tente novamente."
    case "falha_callback":
      return "O Mercado Livre não concluiu a autorização."
    default:
      return "Autorização não concluída."
  }
}

export function IntegrationCard({
  organizationId,
  managers,
  settings = false,
}: {
  organizationId: Id<"organizations">
  managers: boolean
  settings?: boolean
}) {
  const [data, setData] = useState<Account | null>(null)
  const [requestError, setError] = useState("")
  const authError = useSyncExternalStore(subscribeToNavigation, oauthError, () => "")
  const [version, setVersion] = useState(0)
  const error = requestError || (version === 0 ? authError : "")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/ml/workspace-account?organizationId=${encodeURIComponent(organizationId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        const j = await r.json()
        if (!r.ok || !j.ok || j.data.organizationId !== organizationId)
          throw Error(j.error ?? "Não foi possível consultar.")
        return j.data as Account
      })
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [organizationId, version])
  function refresh() {
    setError("")
    setData(null)
    setVersion((v) => v + 1)
  }
  async function disconnect() {
    if (
      !window.confirm(
        "Desconectar o Mercado Livre desta empresa? Os pedidos antigos não serão apagados.",
      )
    )
      return
    setBusy(true)
    try {
      const r = await fetch(
        `/api/ml/disconnect?organizationId=${encodeURIComponent(organizationId)}`,
        { method: "POST" },
      )
      const j = await r.json()
      if (!r.ok || !j.ok) throw Error(j.error ?? "Erro ao desconectar.")
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível desconectar.")
    } finally {
      setBusy(false)
    }
  }
  const disconnectButton = managers && data?.connected && (
    <Button
      variant={settings ? "ghost" : "outline"}
      className={settings ? "sf-remove" : ""}
      disabled={busy}
      onClick={() => void disconnect()}
    >
      <Unlink size={15} /> {busy ? "Desconectando…" : "Desconectar"}
    </Button>
  )
  return (
    <Section
      title="Mercado Livre"
      icon={settings ? <Link2 size={17} /> : undefined}
      description={settings ? undefined : "Conecte a conta de vendedor desta empresa."}
    >
      <div className="bc-row bc-between sf-account">
        <div className="bc-row sf-identity">
          <div className="grid size-12 place-items-center rounded-xl bg-amber-100 text-amber-800">
            <Store size={25} />
          </div>
          <div>
            <strong>
              {data?.verified ? (data.nickname ?? "Conta autorizada") : "Conta de vendedor"}
            </strong>
            <div className="bc-subtle">
              {data?.verified
                ? data.sellerId
                  ? "ID " + data.sellerId
                  : "Conta de vendedor"
                : data?.connected
                  ? "Aguardando a validação da conta."
                  : settings && !data
                    ? error
                      ? "Revise a conexão."
                      : "Consultando a conexão…"
                    : "Autorize pelo site oficial."}
            </div>
          </div>
        </div>
        <span role="status" className={`bc-tag ${data?.verified ? "good" : "warn"}`}>
          {data?.verified ? <CircleCheck size={14} /> : <CircleAlert size={14} />}
          {!data
            ? error
              ? "Falha na verificação"
              : "Verificando"
            : data.verified
              ? "Conectado"
              : data.connected
                ? "Reconectar"
                : data.configured
                  ? "Desconectado"
                  : "Configuração pendente"}
        </span>
      </div>
      {data && !data.configured && (
        <p className="bc-alert mt-4">
          A integração deste ambiente ainda precisa ser habilitada pelo administrador da plataforma.
          Não é necessário cadastrar chaves por empresa.
        </p>
      )}
      {error && (
        <p role="alert" className="bc-alert error mt-4">
          {error}
        </p>
      )}
      <div className="bc-row mt-4 sf-actions sf-connection">
        {managers && (
          <Button
            asChild={!!data?.configured}
            variant={settings && data?.verified ? "outline" : "default"}
            disabled={!data?.configured}
          >
            {data?.configured ? (
              <a href={`/api/ml/connect?organizationId=${encodeURIComponent(organizationId)}`}>
                <Link2 size={16} />
                {data.connected ? "Reconectar" : "Conectar Mercado Livre"}
              </a>
            ) : (
              <>
                <Link2 size={16} /> Conectar Mercado Livre
              </>
            )}
          </Button>
        )}
        {!settings && disconnectButton}
        <Button
          variant="outline"
          onClick={refresh}
          disabled={settings && (busy || (!data && !error))}
        >
          <RefreshCw size={15} /> Atualizar
        </Button>
        {settings && disconnectButton}
      </div>
    </Section>
  )
}
