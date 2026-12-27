// Explicit, one-time production setup. Never invoked by npm run build.
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { validateTarget } from "./production-operations.mjs"

const fields = ["TOKEN_ENCRYPTION_KEY", "MERCADO_LIVRE_CLIENT_ID", "MERCADO_LIVRE_CLIENT_SECRET"]
function cli(args, input) {
  const { PATH, HOME, CONVEX_DEPLOY_KEY } = process.env
  const run = spawnSync("./node_modules/.bin/convex", ["env", ...args], {
    env: { PATH, HOME, CONVEX_DEPLOY_KEY, CONVEX_DISABLE_BEACON: "1", CI: "true", NO_COLOR: "1" },
    timeout: 45000,
    encoding: "utf8",
    // Only the names-only read is captured. The multi-variable setter rejects
    // conflicts by default and receives its input through a private pipe.
    stdio: ["pipe", input === undefined ? "pipe" : "ignore", "ignore"],
    input,
  })
  if (run.status !== 0) throw Error(input === undefined ? "names unavailable" : "update refused")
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
