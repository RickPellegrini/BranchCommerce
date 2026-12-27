// Run only as a pinned production build override AFTER the Next build succeeds.
// No business records, tokens, file names or CLI logs may reach public build logs.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { unzipSync } from "fflate"
import { conferir } from "./caixa/caixa.mjs"
const digest = "17db049501f391aef55017de01cb28d282a51b0df467d8be8e124256587e9074"
function ensure(value) {
  if (!value) throw Error("Release check failed")
}
export function validateTarget(e, sha) {
  ensure(
    e.VERCEL_ENV === "production" &&
      /^[0-9a-f]{40}$/.test(sha) &&
      e.VERCEL_GIT_COMMIT_SHA === sha &&
      e.VERCEL_GIT_COMMIT_REF === "main",
  )
  const name = /^prod:([a-z0-9-]+)[|].+$/.exec(e.CONVEX_DEPLOY_KEY || "")?.[1]
  const url = "https://" + name + ".convex.cloud"
  ensure(
    name &&
      e.NEXT_PUBLIC_CONVEX_URL === url &&
      createHash("sha256").update(url).digest("hex") === digest,
  )
}
export async function verifySnapshot(path, folder) {
  ensure(statSync(path).size <= 512 * 1024 * 1024)
  let expanded = 0
  const parts = unzipSync(readFileSync(path), {
    filter: (entry) => {
      expanded += entry.originalSize
      ensure(expanded <= 1024 ** 3)
      return /^(?:_storage\/|(?:_tables|organizations|transactions|bills)\/documents\.jsonl$)/.test(
        entry.name,
      )
    },
  })
  const files = new Map()
  for (const [key, buf] of Object.entries(parts)) {
    const m = /^_storage\/([a-zA-Z0-9_-]+)(?:\.[a-zA-Z0-9_+-]+)?$/.exec(key)
    if (!m || key === "_storage/documents.jsonl") continue
    ensure(!files.has(m[1]))
    files.set(m[1], buf)
  }
  ensure(parts["_tables/documents.jsonl"] && parts["_storage/documents.jsonl"])
  for (const line of new TextDecoder().decode(parts["_storage/documents.jsonl"]).split("\n")) {
    if (!line.trim()) continue
    const row = JSON.parse(line),
      data = files.get(row._id)
    ensure(
      data &&
        data.length === row.size &&
        createHash("sha256").update(data).digest("base64") === row.sha256,
    )
    files.delete(row._id)
  }
  ensure(!files.size)
  for (const name of ["organizations", "transactions", "bills"]) {
    const key = name + "/documents.jsonl"
    ensure(parts[key])
    mkdirSync(join(folder, name), { mode: 0o700 })
    writeFileSync(join(folder, key), parts[key], { mode: 0o600, flag: "wx" })
  }
  return (await conferir(folder)).classificacao
}
async function checkRoute() {
  const r = await fetch("https://branchcommercehub.com/api/files", {
    method: "HEAD",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  })
  ensure(r.status === 204 && r.headers.get("x-branch-files") === "1")
}
function cli(args, input) {
  const env = { ...process.env, CONVEX_DISABLE_BEACON: "1", CI: "true" }
  for (const k of ["CONVEX_DEPLOYMENT", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY"])
    delete env[k]
  const r = spawnSync("./node_modules/.bin/convex", args, {
    env,
    encoding: "utf8",
    timeout: 240000,
    stdio: ["pipe", "pipe", "pipe"],
    input,
  })
  if (r.status !== 0) {
    const errors = r.stderr ?? ""
    for (const tag of [
      "InvalidModules",
      "InvalidSchema",
      "DeploymentNotConfiguredForNodeActions",
      "AuthenticationFailed",
      "Unauthorized",
      "UnauthorizedError",
      "SchemaValidationFailed",
      "PermissionDenied",
      "InvalidAuthConfig",
      "Forbidden",
      "NotFound",
      "MissingEnvironmentVariable",
      "InvalidConfig",
      "BadRequest",
      "ModuleNotFound",
      "InvalidDeployKey",
      "Typecheck failed",
    ])
      if (errors.includes(tag)) console.error("Convex check:", tag)
    for (const match of errors.matchAll(/error TS(\d{4,6})/g))
      console.error("Convex check: TS" + match[1])
    throw Error("Convex command failed")
  }
  return r.stdout
}
async function run() {
  process.umask(0o077)
  const cmd = process.argv[2],
    sha = process.argv[3]
  ensure(["verify", "publish"].includes(cmd))
  validateTarget(process.env, sha)
  console.log("Release: main and production target verified")
  await checkRoute()
  console.log("Release: authenticated file route ready")
  const args = ["deploy", "--yes", "--codegen", "disable"]
  cli([...args, "--dry-run"])
  console.log("Release: Convex dry run passed")
  const folder = mkdtempSync(join(tmpdir(), "ops-verify-"))
  try {
    const path = join(folder, "export.zip")
    cli(["export", "--include-file-storage", "--path", path])
    console.log("Release: snapshot export complete")
    const result = await verifySnapshot(path, folder)
    ensure(result !== "dados_inconsistentes")
    console.log(
      result === "sem_alertas"
        ? "Release: file checksums and credit review passed"
        : "Release: file checksums passed, historical items need reconciliation",
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  if (cmd !== "publish") return
  // Only fill missing integration settings on this verified deployment, with
  // values already used by this app. Never overwrite an existing setting.
  const names = new Set(cli(["env", "list", "--names-only"]).split(/\s+/))
  const needed = ["MERCADO_LIVRE_CLIENT_ID", "MERCADO_LIVRE_CLIENT_SECRET", "TOKEN_ENCRYPTION_KEY"]
  if (process.env.STORE_SERVER_KEY) needed.push("STORE_SERVER_KEY")
  for (const key of needed) {
    if (names.has(key)) continue
    const value = process.env[key]
    if (!value || /[\r\n]/.test(value)) {
      console.warn("Release: integration variable unavailable", key)
      continue
    }
    cli(["env", "set"], key + "=" + JSON.stringify(value) + "\n")
  }
  console.log("Release: integration configuration checked")
  await checkRoute()
  cli(args)
  console.log("Release: Convex production deployed")
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => {
    console.error("Release stopped at the last reported check. No private data logged.")
    process.exitCode = 1
  })
}
