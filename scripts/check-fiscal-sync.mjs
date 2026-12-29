// Optional one-off production release check. Never called by builds by default.
// tick acquires the same lock as the scheduler. No issue action is reachable.
import { spawnSync } from "node:child_process"
import { setTimeout as wait } from "node:timers/promises"
import { validateTarget } from "./production-operations.mjs"

function invoke(name) {
  const { PATH, HOME, CONVEX_DEPLOY_KEY, NODE_EXTRA_CA_CERTS } = process.env
  const proc = spawnSync(
    process.execPath,
    ["./node_modules/convex/bin/main.js", "run", "fiscalSync:" + name, "{}"],
    {
      encoding: "utf8",
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH,
        HOME,
        CONVEX_DEPLOY_KEY,
        NODE_EXTRA_CA_CERTS,
        CI: "true",
        NO_COLOR: "1",
        CONVEX_DISABLE_BEACON: "1",
      },
    },
  )
  if (proc.status !== 0) throw Error()
  return JSON.parse(proc.stdout)
}
function count(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error()
  return n
}
async function check() {
  validateTarget(process.env, process.argv[2])
  console.log(
    "Fiscal: scheduled sync",
    invoke("tick") === true ? "started" : "already scheduled or unavailable",
  )
  const end = Date.now() + 240000
  while (Date.now() < end) {
    const status = invoke("health")
    if (!status) {
      console.log("Fiscal: check the seller connection and fiscal profile")
      return
    }
    const c = status.counts,
      a = status.archive
    const phase = status.error
      ? "deferred"
      : status.history
        ? "history"
        : status.running || status.scanning || c.queued
          ? "running"
          : "caught-up"
    console.log(
      "Fiscal:",
      phase,
      "queued",
      count(c.queued),
      "linked",
      count(c.linked),
      "other",
      count(c.other),
      "pending",
      count(c.pending),
      "review",
      count(c.review),
      "cancel-events",
      count(c.canceled),
      "retry",
      count(c.retry),
      "archive",
      count(a.total),
      "matched",
      count(a.matched),
      "canceled",
      count(a.canceled),
    )
    if (status.error) {
      const reasons = ["Limite", "Confira", "A consulta", "O Mercado", "Não foi"]
      const i = reasons.findIndex((r) => status.error.startsWith(r))
      console.log(
        "Fiscal: backoff",
        ["rate", "access", "source", "timeout", "archive"][i] ?? "other",
      )
      return
    }
    if (phase === "caught-up") return
    await wait(12000)
  }
  console.log("Fiscal: initial scan continues on the scheduler")
}
// A missing progress sample must never roll back a working dashboard.
check().catch(() => console.log("Fiscal: no progress sample, verify in Notas fiscais"))
