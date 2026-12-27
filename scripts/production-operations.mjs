// Optional, explicit build override for the existing production application.
// Only validates and publishes code. No exports, migrations, customer data,
// account changes, credential transfers or environment variable updates.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { pathToFileURL } from "node:url"
const targetDigest = "17db049501f391aef55017de01cb28d282a51b0df467d8be8e124256587e9074"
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
      createHash("sha256").update(url).digest("hex") === targetDigest,
  )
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
function publishCode(dryRun) {
  const env = { ...process.env, CONVEX_DISABLE_BEACON: "1", CI: "true" }
  for (const key of ["CONVEX_DEPLOYMENT", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY"])
    delete env[key]
  const args = ["deploy", "--yes", "--codegen", "disable"]
  if (dryRun) args.push("--dry-run")
  const result = spawnSync("./node_modules/.bin/convex", args, {
    env,
    timeout: 240000,
    encoding: "utf8",
    stdio: ["ignore", "ignore", "pipe"],
  })
  if (result.status !== 0) {
    for (const tag of [
      "InvalidModules",
      "InvalidSchema",
      "SchemaValidationFailed",
      "PermissionDenied",
      "MissingEnvironmentVariable",
      "Typecheck failed",
    ])
      if (result.stderr?.includes(tag)) console.error("Convex check:", tag)
    throw Error("Convex deploy failed")
  }
}
async function run() {
  const cmd = process.argv[2],
    sha = process.argv[3]
  ensure(["verify", "publish"].includes(cmd))
  validateTarget(process.env, sha)
  console.log("Release: main and production target verified")
  await checkRoute()
  console.log("Release: authenticated file route ready")
  publishCode(true)
  console.log("Release: Convex dry run passed")
  if (cmd !== "publish") return
  await checkRoute()
  publishCode(false)
  console.log("Release: Convex production deployed")
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => {
    console.error("Release stopped at the last reported check. No private data logged.")
    process.exitCode = 1
  })
}
