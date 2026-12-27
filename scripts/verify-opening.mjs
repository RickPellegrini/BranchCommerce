// One-off operator command. Run only with the externally reviewed manifest digest.
import { ConvexHttpClient } from "convex/browser"
import { makeFunctionReference } from "convex/server"
import { createHash } from "node:crypto"
import { validateTarget } from "./production-operations.mjs"

const [, , sha, organizationId, expected] = process.argv
validateTarget(process.env, sha)
if (!/^[a-z0-9]{32}$/.test(organizationId) || !/^[a-f0-9]{64}$/.test(expected))
  throw Error("Invalid manifest parameters")
const client = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL, { logger: false })
client.setAdminAuth(process.env.CONVEX_DEPLOY_KEY)
const inspect = () =>
  client.query(makeFunctionReference("supply:openingManifest"), { organizationId })
async function run() {
  const rows = await inspect()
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
      (await client.mutation(makeFunctionReference("supply:removeOpeningScreenshots"), {
        organizationId,
        files,
        commit,
      })) !== 5
    )
      throw Error("Unexpected count")
    console.log(
      commit
        ? "Correction: removed five verified attachments"
        : "Correction: five exact matches verified",
    )
  }
  if ((await inspect()).length !== 0) throw Error("Check final folder")
  console.log("Correction: empty folder verified")
}
run().catch((error) => {
  const label = String(error.message).match(
    /Unapproved manifest|Attachment mismatch|Product mismatch|Opening mismatch|Metadata mismatch|Digest mismatch|Shared storage|Deletion check failed|Invalid batch|ArgumentValidationError|Unauthorized|Missing metadata|Function not found|Check final folder|Invalid URL|Not authenticated|Could not find public function|Could not find internal function|Internal Server Error/i,
  )?.[0]
  console.error("Correction stopped", label || "Verification failed")
  process.exitCode = 1
})
