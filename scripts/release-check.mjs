import { pathToFileURL } from "node:url"

const host = "branchcommercehub.com"
const base = "e905e0547b3aaf9c8586d21c735012d650dba69c"

export async function checkRelease(mode, env, request = fetch) {
  if (!["validar", "preparar", "publicar", "confirmar"].includes(mode))
    throw Error("Etapa inválida.")
  const { VERCEL_TOKEN: token, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: id } = env
  if (!token || !team || !id) throw Error("Faltam credenciais da Vercel.")
  const read = async (path) => {
    const url = new URL(path, "https://api.vercel.com")
    url.searchParams.set("teamId", team)
    const response = await request(url, {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw Error("A Vercel recusou a verificação (HTTP " + response.status + ").")
    return response.json()
  }
  const project = await read("/v9/projects/" + encodeURIComponent(id))
  if (project.id !== id || project.accountId !== team || project.name !== "branch-commerce") {
    throw Error("Confirme o projeto e a equipe antes de publicar.")
  }
  const active = await read("/v13/deployments/" + host)
  if (
    (active.projectId ?? active.project?.id) !== id ||
    active.target !== "production" ||
    active.readyState !== "READY"
  ) {
    throw Error("O domínio não está na produção esperada.")
  }
  if (mode === "confirmar") {
    if (
      !env.STAGED_URL ||
      !active.url ||
      env.STAGED_URL.replace(/\/$/, "") !== "https://" + active.url
    )
      throw Error("O domínio ainda não está na versão preparada.")
  }
  if (mode === "preparar" && (active.meta?.githubCommitSha ?? active.gitSource?.sha) !== base) {
    throw Error("A versão pública mudou. Reavalie a transição antes de continuar.")
  }
  if (env.STAGED_URL && mode !== "confirmar") {
    if (!/^https:\/\/[a-zA-Z0-9-]+\.vercel\.app\/?$/.test(env.STAGED_URL))
      throw Error("URL da versão inválida.")
    const staged = await read("/v13/deployments/" + new URL(env.STAGED_URL).hostname)
    if (
      staged.url !== new URL(env.STAGED_URL).hostname ||
      (staged.projectId ?? staged.project?.id) !== id ||
      staged.target !== "production" ||
      staged.readyState !== "READY" ||
      staged.id === active.id
    ) {
      throw Error("Versão em espera incompatível com o projeto.")
    }
  }
  if (mode === "validar" || mode === "preparar") return
  const health = await request("https://" + host + "/api/files", {
    method: "HEAD",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  })
  if (health.status !== 204 || health.headers.get("x-branch-files") !== "1") {
    throw Error("A rota privada ainda não está pronta no domínio.")
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await checkRelease(process.argv[2], process.env)
  console.log("Projeto, domínio e etapa conferidos.")
}
