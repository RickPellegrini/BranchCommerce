// Explicit, one-time production setup. Never invoked by npm run build.
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { validateTarget } from "./production-operations.mjs"

const fields = ["TOKEN_ENCRYPTION_KEY", "MERCADO_LIVRE_CLIENT_ID", "MERCADO_LIVRE_CLIENT_SECRET"]
const hints = [
  [/do not have permission|permission denied|forbidden|403/i, "deployment permission denied"],
  [/unauthorized|401|invalid deploy key/i, "deployment authorization failed"],
  [/network|fetch failed|ENOTFOUND|ECONN|certificate/i, "connection failed"],
  [/command|option|usage:/i, "CLI options not supported"],
  [/requires Node|module not found|cannot find module/i, "CLI runtime missing"],
  [/already exist/i, "concurrent configuration change"],
]
function cli(args, input) {
  const { PATH, HOME, CONVEX_DEPLOY_KEY, NODE_EXTRA_CA_CERTS } = process.env
  const run = spawnSync(process.execPath, ["./node_modules/convex/bin/main.js", "env", ...args], {
    env: {
      PATH,
      HOME,
      CONVEX_DEPLOY_KEY,
      NODE_EXTRA_CA_CERTS,
      CONVEX_DISABLE_BEACON: "1",
      CI: "true",
      NO_COLOR: "1",
    },
    timeout: 45000,
    encoding: "utf8",
    // Never print either stream. The multi-variable setter rejects
    // conflicts by default and receives its input through a private pipe.
    stdio: ["pipe", input === undefined ? "pipe" : "ignore", "pipe"],
    input,
  })
  if (run.status !== 0) {
    const hint = hints.find(([pattern]) => pattern.test(run.stderr ?? ""))
    if (hint) console.error("ML worker: CLI diagnostic", hint[1])
    if (run.error) console.error("ML worker: CLI process failed to complete")
    throw Error(input === undefined ? "names unavailable" : "update refused")
  }
  return run.stdout ?? ""
}

export function configureMissing(env, invoke) {
  const read = () => {
    const names = invoke(["list", "--names-only"])
      .split(/\r?\n/)
      .map((n) => n.trim())
      .filter(Boolean)
    if (!names.every((n) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(n))) throw Error("unexpected format")
    return new Set(names)
  }
  const before = read()
  const missing = fields.filter((name) => !before.has(name))
  if (!missing.length) return 0
  const input = missing
    .map((name) => {
      const value = env[name]
      if (!value || value.trim() !== value || /[\r\n'\0]/u.test(value))
        throw Error("source unavailable")
      return name + "='" + value + "'"
    })
    .join("\n")
  invoke(["set"], input)
  const after = read()
  if (fields.some((n) => !after.has(n))) throw Error("verification failed")
  return missing.length
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    validateTarget(process.env, process.argv[2])
    console.log("ML worker: production destination verified")
    const count = configureMissing(process.env, cli)
    console.log("ML worker: missing settings added", count, "and names verified")
  } catch (error) {
    const reasons = [
      "names unavailable",
      "update refused",
      "unexpected format",
      "source unavailable",
      "verification failed",
    ]
    console.error(
      "ML worker: setup stopped",
      reasons.includes(error?.message) ? error.message : "target or CLI check failed",
    )
    process.exitCode = 1
  }
}
