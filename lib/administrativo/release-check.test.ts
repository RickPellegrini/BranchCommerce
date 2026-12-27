import { expect, it, vi } from "vitest"
import { checkRelease } from "../../scripts/release-check.mjs"

const env = { VERCEL_TOKEN: "mock", VERCEL_ORG_ID: "team", VERCEL_PROJECT_ID: "project" }
const staging = { ...env, STAGED_URL: "https://new.vercel.app" }
function fixture() {
  const project = { id: "project", accountId: "team", name: "branch-commerce" }
  const active = {
    id: "active",
    projectId: "project",
    target: "production",
    readyState: "READY",
    url: "old.vercel.app",
    meta: { githubCommitSha: "e905e0547b3aaf9c8586d21c735012d650dba69c" },
  }
  const pending = { ...active, id: "candidate", url: "new.vercel.app" }
  const read = vi.fn(async (url: URL | RequestInfo, init?: RequestInit) => {
    const target = new URL(String(url))
    expect(init?.redirect).toBe("error")
    if (target.hostname === "branchcommercehub.com") {
      expect(init?.method).toBe("HEAD")
      expect(init?.headers).toBeUndefined()
      return new Response(null, { status: 204, headers: { "X-Branch-Files": "1" } })
    }
    expect(target.origin).toBe("https://api.vercel.com")
    expect(target.searchParams.get("teamId")).toBe("team")
    expect(init?.headers).toEqual({ Authorization: "Bearer mock" })
    if (target.pathname.startsWith("/v9/")) return Response.json(project)
    return Response.json(target.pathname.endsWith("new.vercel.app") ? pending : active)
  })
  return { project, active, pending, read }
}

it("confere a credencial sem ativar nada nem depender da rota nova", async () => {
  const { read } = fixture()
  await checkRelease("validar", env, read)
  expect(read).toHaveBeenCalledTimes(2)
  await expect(checkRelease("validar", {}, read)).rejects.toThrow(/credenciais/)
  read.mockResolvedValueOnce(new Response(null, { status: 403 }))
  await expect(checkRelease("publicar", env, read)).rejects.toThrow(/403/)
})
it("rejeita equipe, empresa ou versão pública incompatíveis", async () => {
  const { project, active, read } = fixture()
  await checkRelease("preparar", env, read)
  active.meta.githubCommitSha = "changed"
  await expect(checkRelease("preparar", env, read)).rejects.toThrow(/mudou/)
  active.target = "preview"
  await expect(checkRelease("publicar", env, read)).rejects.toThrow(/produção/)
  project.accountId = "wrong"
  await expect(checkRelease("publicar", env, read)).rejects.toThrow(/equipe/)
})
it("confere a versão em espera e exige a rota no domínio antes de alterar o servidor", async () => {
  const { pending, read } = fixture()
  await checkRelease("publicar", staging, read)
  expect(read).toHaveBeenCalledTimes(4)
  pending.projectId = "other"
  await expect(checkRelease("publicar", staging, read)).rejects.toThrow(/incompatível/)
  await expect(
    checkRelease("publicar", { ...env, STAGED_URL: "https://wrong.invalid" }, read),
  ).rejects.toThrow(/URL/)
  const noRoute = async (url: URL | RequestInfo, init?: RequestInit) =>
    init?.method === "HEAD" ? new Response(null, { status: 404 }) : read(url, init)
  await expect(checkRelease("publicar", env, noRoute)).rejects.toThrow(/rota/)
})
it("confere a versão exata depois da ativação", async () => {
  const { active, read } = fixture()
  await expect(checkRelease("confirmar", staging, read)).rejects.toThrow(/não está/)
  active.url = "new.vercel.app"
  await checkRelease("confirmar", staging, read)
})
