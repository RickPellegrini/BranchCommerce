// V2: shared-key extension APIs are retired. Reviews use visible page data.
export function GET() {
  return Response.json({ ok: false, error: "Endpoint legado desativado." }, { status: 410 })
}
export const POST = GET
export function OPTIONS() {
  return new Response(null, { status: 410 })
}
