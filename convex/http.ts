import { fileMime, opsMetadata, maxOpsBytes } from "../lib/administrativo/ops-files"
import type { Id } from "./_generated/dataModel"
import { httpRouter } from "convex/server"
import {
  fileDisposition,
  privateHeaders,
  readPrivateFileRequest,
} from "../lib/administrativo/private-files"
import { internal } from "./_generated/api"
import { receiveWebhook } from "./billingGateway"
import { httpAction } from "./_generated/server"

const http = httpRouter()

http.route({
  path: "/api/files",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const deny = (status: number) => new Response(null, { status, headers: privateHeaders })
    if (!(await ctx.auth.getUserIdentity())) return deny(401)
    const args = readPrivateFileRequest(request)
    if (!args) return deny(400)
    const file = await ctx.runQuery(internal.privateFiles.resolveDownload, args)
    if (!file) return deny(404)
    const blob = await ctx.storage.get(file.storageId)
    if (!blob) return deny(404)
    return new Response(blob.stream(), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/octet-stream",
        "Content-Disposition": fileDisposition(file.name),
      },
    })
  }),
})

http.route({
  path: "/api/files",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const deny = (status: number) => new Response(null, { status, headers: privateHeaders })
    if (!(await ctx.auth.getUserIdentity())) return deny(401)
    try {
      const data = opsMetadata(request.headers)
      if (!data) return deny(400)
      const args = { organizationId: data.organizationId as Id<"organizations">, kind: data.kind }
      await ctx.runQuery(internal.ops.authorizeUpload, args)
      if (Number(request.headers.get("content-length")) > maxOpsBytes) return deny(413)
      const buffer = await request.arrayBuffer()
      const type = fileMime(new Uint8Array(buffer), data.name, data.kind)
      if (!type) return deny(400)
      const storageId = await ctx.storage.store(new Blob([buffer], { type }))
      try {
        const id = await ctx.runMutation(internal.ops.registerUpload, {
          ...args,
          name: data.name,
          contentType: type,
          storageId,
        })
        return Response.json({ id }, { headers: privateHeaders })
      } catch {
        await ctx.storage.delete(storageId)
        return deny(403)
      }
    } catch {
      return deny(400)
    }
  }),
})
http.route({ path: "/billing/mercadopago", method: "POST", handler: httpAction(receiveWebhook) })
export default http
