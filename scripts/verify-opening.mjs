// One-off operator command. Run only with the externally reviewed manifest digest.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { validateTarget } from "./production-operations.mjs"

const [, , sha, organizationId, expected] = process.argv
validateTarget(process.env, sha)
if (!/^[a-z0-9]{32}$/.test(organizationId) || !/^[a-f0-9]{64}$/.test(expected))
  throw Error("Invalid manifest parameters")
const env = { ...process.env, CI: "true", CONVEX_DISABLE_BEACON: "1" }
for (const k of ["CONVEX_DEPLOYMENT", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY"])
  delete env[k]
function run(...args) {
  const r = spawnSync("./node_modules/.bin/convex", ["run", ...args], {
    env,
    encoding: "utf8",
    timeout: 45000,
    stdio: ["ignore", "pipe", "pipe"],
  })
  if (r.status !== 0) {
    const label = r.stderr?.match(
      /Attachment mismatch|Product mismatch|Opening mismatch|Metadata mismatch|Digest mismatch|Shared storage|Deletion check failed|Invalid batch|ArgumentValidationError|Unauthorized|Query failed|Function not found/i,
    )?.[0]
    throw Error(label || "Command failed")
  }
  return JSON.parse(r.stdout)
}
const evidence = `const rows=await ctx.db.query("opsFiles").withIndex("by_organizationId_and_kind_and_photoProductId_and_boundAt", q=>q.eq("organizationId", "${organizationId}").eq("kind","evidence").eq("photoProductId",undefined).gt("boundAt",0)).take(6)
  return await Promise.all(rows.map(async r=>[r._id,r.name,r.size,(await ctx.db.system.get("_storage",r.storageId))?.sha256??""]))`
const rows = run("--inline-query", evidence)
const manifest = rows
  .map(([id, name, size, sum]) => [
    id,
    name,
    size,
    /^[\da-f]{64}$/.test(sum) ? sum : Buffer.from(sum, "base64").toString("hex"),
  ])
  .sort()
if (
  manifest.length !== 5 ||
  createHash("sha256")
    .update(JSON.stringify([organizationId, manifest]))
    .digest("hex") !== expected
)
  throw Error("Unapproved manifest")
const files = manifest.map(([id, name, size, sha256]) => ({ id, name, size, sha256 }))
for (const commit of [false, true]) {
  if (
    run("supply:removeOpeningScreenshots", JSON.stringify({ organizationId, files, commit })) !== 5
  )
    throw Error("Unexpected count")
  console.log(
    commit
      ? "Correction: removed five verified attachments"
      : "Correction: five exact matches verified",
  )
}
if (run("--inline-query", evidence).length !== 0) throw Error("Check final folder")
console.log("Correction: empty folder verified")
